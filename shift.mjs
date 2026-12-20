import {defineHarness} from '@future-agi/omega-sdk';
import {mkdirSync} from 'node:fs';
import {setTimeout as pause} from 'node:timers/promises';
import {ledger, transaction, atomic} from './storage.mjs';
import {sweep, openWindow, reconcile} from './lab.mjs';
import {prioritize, reproduce} from './agents.mjs';
import {report} from './report.mjs';

const name = process.argv[2] ?? 'night-shift';
if (!['demo','night-shift'].includes(name)) throw new Error('Expected demo or night-shift');
const demo = name==='demo';
const interval = demo ? 6000 : 60000;
const last = demo ? 2 : 361;
for (const dir of ['.private','runs']) mkdirSync(dir,{recursive:true,mode:0o700});
const db = ledger('.private/'+name+'.sqlite');
const events = db.prepare('SELECT * FROM events ORDER BY id').all().map(({details,...row})=>({...row,...JSON.parse(details)}));
const path = 'runs/'+name;
const harness = await defineHarness({name:'recovery-investigator',rootDir:'.omega/'+name+'/harness'}).start();

function publish() {
  atomic(path+'.jsonl',events.map(e=>JSON.stringify(e)+'\n').join(''));
  atomic(path+'.md',report(events,name,last));
}

function record(batch, stage, payload) {
  const stamp = new Date().toISOString();
  const {lastInsertRowid:id} = db.prepare('INSERT INTO events(stamp,batch,stage,details) VALUES(?,?,?,?)')
    .run(stamp,batch,stage,JSON.stringify(payload));
  events.push({id, stamp,batch,stage,...payload});
}

async function checkpoint(batch, stage, action) {
  const previous = events.find(e=>e.batch===batch && e.stage===stage);
  if (previous) {
    console.log('  Reused checkpoint #'+previous.id+'  '+stage+'  '+previous.sha.slice(0,12));
    return previous.data;
  }
  const result = await harness.defineAgentProcess({name:stage,main:async ctx=>{
    const data = await action();
    const receipt = await ctx.artifacts.put(JSON.stringify(data),{kind:'json',label:stage+'-'+batch});
    return {data,processId:ctx.processId,sha:receipt.sha256};
  }}).start();
  if (result.record.status!=='stopped' || !result.value) throw new Error('Failed stage '+stage);
  transaction(db,()=>record(batch,stage,result.value));
  publish();
  const e = events.at(-1);
  console.log('  Saved checkpoint #'+e.id+'  '+stage+'  '+e.sha.slice(0,12)+'  '+e.stamp);
  return e.data;
}

function delayedChecks(batch) {
  return transaction(db,()=>{
    const cached = db.prepare('SELECT result FROM windows WHERE batch=?').get(batch);
    if (cached) return JSON.parse(cached.result);
    const opened = openWindow(db,batch,Date.now(),interval,last);
    const results = reconcile(db,Date.now());
    db.prepare('INSERT INTO windows VALUES(?,?)').run(batch,JSON.stringify({opened,results}));
    return {opened,results};
  });
}

async function runBatch(batch, start) {
  await pause(Math.max(0,start+batch*interval-Date.now()));
  console.log('Batch '+batch+' / '+last+'   |   Omega');
  const scan = await checkpoint(batch,'scout',()=>sweep(batch));
  if (demo && !batch && events.at(-1).stage==='scout') await pause(5000);
  const due = db.prepare('SELECT max(due) AS at FROM probes WHERE batch+CAST(substr(key,instr(key,\'/\')+1) AS INTEGER)<=?').get(batch).at;
  if (due) await pause(Math.max(0,due-Date.now()));
  const delay = await checkpoint(batch,'reconciler',()=>delayedChecks(batch));
  await checkpoint(batch,'examiner',async ()=>{
    const evidence={...scan.counts,delayedExtras:delay.results.reduce((n,r)=>n+r.extra,0)};
    const decisions=await prioritize(evidence,!demo && [1,60,120,180,240,300,last].includes(batch));
    return {cases:reproduce(scan.examples,decisions)};
  });
}

async function run() {
  if (events.at(-1)?.stage==='complete') return publish();
  const prior=events.filter(e=>e.stage==='examiner').length;
  record(prior,events.length?'resume':'start',{mode:name,interval,last});
  publish();
  console.log(name+' | '+events.at(-1).stage+' | '+prior+' completed batches');
  const start=Date.parse(events[0].stamp);
  for (let batch=prior; batch<=last; batch++) await runBatch(batch,start);
  record(last,'complete',{batches:last+1});
  publish();
  console.log('Complete. Read '+path+'.md');
}
try { await run(); } finally { db.close(); await harness.stop(); }
