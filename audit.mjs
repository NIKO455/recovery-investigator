import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { investigate } from './engine.mjs';
import { sweep } from './lab.mjs';

const STAGES = new Set(['start', 'resume', 'scout', 'reconciler', 'examiner', 'complete']);
const CASE_KEYS = ['path', 'pick', 'seed', 'source', 'tickets'];
const MODEL_CASE_KEYS = ['model', 'path', 'pick', 'role', 'seed', 'source', 'tickets'];
const START_KEYS = ['batch', 'id', 'interval', 'last', 'mode', 'stage', 'stamp'];
const COMPLETE_KEYS = ['batch', 'batches', 'id', 'stage', 'stamp'];

function ownKeys(value) {
  return Object.keys(value).sort((a,b)=>a.localeCompare(b));
}

function assertExactKeys(value, expected, label) {
  assert.deepEqual(ownKeys(value), [...expected].sort((a,b)=>a.localeCompare(b)), `Unexpected keys in ${label}`);
}

export function parseJsonl(text) {
  const trimmed = text.trim();
  assert.notEqual(trimmed, '', 'Empty input');
  const rows = trimmed.split('\n').map((line, index) => {
    try {
      return JSON.parse(line);
    } catch (error) {
      throw new Error('Invalid JSON on line '+(index+1), {cause:error});
    }
  });
  assert.notEqual(rows.length, 0, 'Empty input');
  return rows;
}

export function parseRetryKey(key) {
  const parts = key.split('/');
  assert.equal(parts.length, 3, `Invalid retry key: ${key}`);
  const [batchText, ageText, marginText] = parts;
  const batch = Number(batchText);
  const age = Number(ageText);
  const margin = Number(marginText);
  assert.equal(Number.isInteger(batch), true, `Invalid batch in retry key: ${key}`);
  assert.equal(Number.isInteger(age), true, `Invalid age in retry key: ${key}`);
  assert.ok(Number.isFinite(margin), `Invalid margin in retry key: ${key}`);
  return { batch, age, margin };
}

export function expectedRetryMath(interval, key) {
  const parsed = typeof key === 'string' ? parseRetryKey(key) : key;
  const bornBatch = parsed.batch;
  const dueBatch = bornBatch + parsed.age;
  const dueMs = interval * parsed.age;
  const expiryMs = dueMs + interval * parsed.margin;
  return {
    bornBatch,
    age: parsed.age,
    margin: parsed.margin,
    dueBatch,
    dueMs,
    expiryMs,
  };
}

export function actualCase(decision) {
  const report = investigate(decision.seed);
  return {
    seed: decision.seed,
    path: report.scenario.attempts.map(attempt => attempt.outcome),
    tickets: Object.values(report.policies).map(policy => policy.metrics.ticketsCreated),
  };
}

export function nextActions(summary) {
  const actions = [];
  if (summary.fallbackCount > 0) {
    actions.push('- Remove fallback-only examiner choices from automated conclusions.');
  }
  if (summary.lateRetryMisses > 0) {
    actions.push('- Extend or align the receiver cache with the latest delayed blind retries.');
  }
  if (summary.delayedRetryCount > 0) {
    actions.push('- Look up the operation key before retrying. A cache can expire before recovery.');
  }
  if (summary.pendingReviewCount > 0) {
    actions.push('- Keep a manual review path for unresolved lookup outages.');
  }
  if (summary.fallbackCount === 0 && summary.lateRetryMisses === 0 && summary.pendingReviewCount === 0) {
    actions.push('- No new counterexample changed the current engineering priorities.');
  }
  return actions;
}

export function checkRetries({batch,data}, first, pending) {
  assertExactKeys(data, ['opened', 'results'], 'reconciler');
  const keys = [1,5,30,60,180,360].filter(age => batch+age<=first.last)
    .flatMap(age => [-0.25,0.25].map(margin => [batch,age,margin].join('/')));
  assert.deepEqual(data.opened,keys);
  for (const key of keys) pending.set(key,expectedRetryMath(first.interval,key));
  let late = 0;
  for (const item of data.results) {
    assertExactKeys(item,['elapsedMs','extra','key','safe'],'retry');
    const math = pending.get(item.key);
    assert.ok(math,'Unknown or repeated probe');
    assert.ok(Number.isSafeInteger(item.elapsedMs) && item.elapsedMs >= math.dueMs);
    assert.equal(item.extra,Number(item.elapsedMs >= math.expiryMs));
    assert.equal(item.safe,1);
    if (math.margin > 0) late += item.extra;
    pending.delete(item.key);
  }
  return {total:data.results.length,late};
}

function decisionLabel(decision, role) {
  if (!role) {
    assertExactKeys(decision,CASE_KEYS,'baseline decision');
    assert.equal(decision.source,'baseline');
    return 'baseline:baseline:'+decision.pick;
  }
  assert.equal(decision.role,role);
  if (decision.source==='fallback') {
    assertExactKeys(decision,[...CASE_KEYS,'role'],'fallback decision');
  } else {
    assertExactKeys(decision,MODEL_CASE_KEYS,'model decision');
    assert.equal(decision.source,'tirion');
    assert.match(decision.model,/^[a-zA-Z0-9.-]+$/);
  }
  return [role,decision.source,decision.model??'',decision.pick].join(':');
}

export function checkDecisions({batch,data},mode,scan,stats) {
  assertExactKeys(data,['cases'],'examiner');
  const model = mode==='night-shift' && [1,60,120,180,240,300,361].includes(batch);
  const roles = model ? ['triage','challenge'] : [];
  assert.equal(data.cases.length,model ? 2 : 3);
  assert.equal(new Set(data.cases.map(item=>item.pick)).size,data.cases.length);
  for (const [index,decision] of data.cases.entries()) {
    const label = decisionLabel(decision,roles[index]);
    assert.ok(Object.hasOwn(scan.examples,decision.pick));
    assert.equal(decision.seed,scan.examples[decision.pick]);
    const actual = actualCase(decision);
    assert.deepEqual(decision.path,actual.path,'Examiner path mismatch');
    assert.deepEqual(decision.tickets,actual.tickets,'Examiner tickets mismatch');
    stats.set(label,(stats.get(label)??0)+1);
  }
  return data.cases.filter(c=>c.source==='fallback').length;
}

export function auditRows(rows) {
  const first = rows[0];
  const end = rows.at(-1);

  assertExactKeys(first, START_KEYS, 'start event');
  assert.equal(first.stage, 'start');
  assert.ok(['demo', 'night-shift'].includes(first.mode), 'Unexpected mode');
  assertExactKeys(end, COMPLETE_KEYS, 'complete event');
  assert.equal(end.stage, 'complete');

  const mode = first.mode;
  assert.equal(first.interval, mode === 'demo' ? 6000 : 60000);
  const last = mode === 'demo' ? 2 : 361;
  assert.equal(first.last, last, 'Unexpected last batch for mode');
  assert.equal(end.batch, last, 'Unexpected final batch');
  assert.equal(end.batches, last + 1, 'Unexpected completed batch count');

  const scans = [];
  const decisionStats = new Map();
  const pending = new Map();
  let delayedRetryCount = 0;
  let lateRetryMisses = 0;
  let fallbackCount = 0;
  let pendingReviewCount = 0;
  let count = 0;
  let previousStamp = Date.parse(first.stamp);

  for (const [index, event] of rows.entries()) {
    assert.equal(event.id, index + 1, 'Unexpected event id sequence');
    assert.ok(STAGES.has(event.stage), `Unexpected stage ${event.stage}`);
    const stamp = Date.parse(event.stamp);
    assert.equal(Number.isNaN(stamp), false, 'Invalid timestamp');
    assert.ok(stamp >= previousStamp, 'Non-monotonic timestamp');
    previousStamp = stamp;

    if (event===first || event===end) continue;
    if (event.stage==='resume') {
      assertExactKeys(event,START_KEYS,'resume event');
      assert.equal(event.mode,mode);
      assert.equal(event.interval,first.interval);
      assert.equal(event.last,last);
      assert.equal(event.batch,Math.floor(count/3));
      continue;
    }

    const expectedStage = ['scout', 'reconciler', 'examiner'][count % 3];
    const expectedBatch = Math.floor(count / 3);
    assert.equal(event.stage, expectedStage, 'Unexpected stage order');
    assert.equal(event.batch, expectedBatch, 'Unexpected batch order');
    assert.ok(event.processId.startsWith('agent_process_'), 'Unexpected process id');

    count += 1;
    assertExactKeys(event, ['batch', 'data', 'id', 'processId', 'sha', 'stage', 'stamp'], 'process');
    if (event.stage === 'scout') {
      assert.deepEqual(event.data, sweep(event.batch), 'Scout mismatch at batch ' + event.batch);
      scans.push(event.data);
      pendingReviewCount += event.data.counts.verifyManually;
    } else if (event.stage === 'reconciler') {
      const checks = checkRetries(event,first,pending);
      delayedRetryCount += checks.total;
      lateRetryMisses += checks.late;
    } else {
      fallbackCount += checkDecisions(event,mode,scans.at(-1),decisionStats);
    }
  }

  assert.equal(count, 3 * (last + 1), 'Unexpected processed stage count');
  assert.equal(pending.size, 0, 'Unresolved probes remain');

  const decisionTable = [...decisionStats.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([label, seen]) => {
      const parts = label.split(':');
      if (parts[0] === 'baseline') {
        return { role: 'baseline', source: parts[1], model: '-', pick: parts[2], count: seen };
      }
      return { role: parts[0], source: parts[1], model: parts[2] || '-', pick: parts[3], count: seen };
    });

  return {
    mode,
    last,
    scenarioCount: scans.length * 5000,
    delayedRetryCount,
    lateRetryMisses,
    fallbackCount,
    pendingReviewCount,
    decisionTable,
    nextEngineeringActions: nextActions({ delayedRetryCount, lateRetryMisses, fallbackCount, pendingReviewCount }),
  };
}

export function renderDigest(summary, pathLabel) {
  const lines = [
    '# Audit digest',
    '',
    `- File: ${pathLabel}`,
    `- Mode: ${summary.mode}`,
    `- Replayed scenarios: ${summary.scenarioCount}`,
    `- Real delayed retries checked: ${summary.delayedRetryCount}`,
    `- Late blind retries that missed the longer cache: ${summary.lateRetryMisses}`,
    `- Fallback examiner decisions: ${summary.fallbackCount}`,
    '',
    '## Actual model decisions by role',
    '',
    '| Role | Source | Model | Pick | Count |',
    '|---|---|---|---|---:|',
    ...summary.decisionTable.map(row => `| ${row.role} | ${row.source} | ${row.model} | ${row.pick} | ${row.count} |`),
    '',
    '## Next engineering actions',
    '',
    ...summary.nextEngineeringActions,
  ];
  return lines.join('\n');
}

export function auditText(text, pathLabel = 'input') {
  const rows = parseJsonl(text);
  const summary = auditRows(rows);
  return renderDigest(summary, pathLabel);
}

function main(argv) {
  if (argv[2] === 'runs/demo.jsonl') {
    console.log(auditText(readFileSync('runs/demo.jsonl','utf8'),'runs/demo.jsonl'));
  } else if (argv[2] === 'runs/night-shift.jsonl') {
    console.log(auditText(readFileSync('runs/night-shift.jsonl','utf8'),'runs/night-shift.jsonl'));
  } else {
    throw new Error('Select runs/demo.jsonl or runs/night-shift.jsonl');
  }
}

if (import.meta.main) {
  main(process.argv);
}
