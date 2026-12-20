import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {report} from './report.mjs';

const demo = process.argv[2]==='demo';
const mode=demo?'demo':'night-shift';
const root='runs/'+mode;
const rows=readFileSync(root+'.jsonl','utf8').trim().split('\n').map(line=>JSON.parse(line));
const last=demo?2:361;
const stages=['scout','reconciler','examiner'];
const pending=new Set();
const agents=new Set();
const first=rows[0];
const end=rows.at(-1);
assert.equal(first.stage,'start');
assert.equal(first.mode,mode);
assert.equal(end.stage,'complete');
assert.equal(end.batches,last+1);
const elapsed=Date.parse(end.stamp)-Date.parse(first.stamp);
assert.ok(elapsed>=last*(demo?6000:60000));
let count=0;
let gap=0;
let delayed=0;
let ai=0;

function checkWindow(data) {
  for (const key of data.opened) {
    assert.ok(!pending.has(key));
    pending.add(key);
  }
  for (const item of data.results) {
    const age=Number(item.key.split('/')[1]);
    assert.ok(pending.delete(item.key));
    assert.equal(item.safe,1);
    assert.ok(item.elapsedMs>=age*first.interval);
    delayed++;
  }
}

for (const [i,e] of rows.entries()) {
  assert.equal(e.id,i+1);
  const diff=Date.parse(e.stamp)-Date.parse(rows[Math.max(i-1,0)].stamp);
  assert.ok(diff>=0);
  gap=Math.max(gap,diff);
  if (e.stage==='resume' || e===first || e===end) continue;
  assert.equal(e.stage,stages[count%3]);
  assert.equal(e.batch,Math.floor(count/3));
  assert.ok(e.processId.startsWith('agent_process_') && !agents.has(e.processId));
  agents.add(e.processId);
  assert.equal(createHash('sha256').update(JSON.stringify(e.data)).digest('hex'), e.sha);
  if (e.stage==='scout') assert.equal(e.data.start,e.batch*5000);
  if (e.stage==='reconciler') checkWindow(e.data);
  if (e.stage==='examiner') ai+=e.data.cases.filter(c=>c.source==='tirion').length;
  count++;
}
assert.equal(count,3*(last+1));
assert.equal(pending.size,0);
assert.equal(delayed,[1,5,30,60,180,360].reduce((n,a)=>n+2*Math.max(0,last+1-a),0));
assert.equal(readFileSync(root+'.md','utf8'),report(rows,mode,last));
assert.ok(demo || gap<=150000,'Long gap in overnight activity. Inspect the run.');
console.log({mode,elapsedMinutes:elapsed/60000,largestGapMs:gap,agentProcesses:count,delayed,ai});
