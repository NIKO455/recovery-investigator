import test from 'node:test';
import assert from 'node:assert/strict';
import { investigate } from './engine.mjs';
import { actualCase, auditText, expectedRetryMath, parseRetryKey, checkDecisions, checkRetries } from './audit.mjs';

import {sweep} from './lab.mjs';
import {reproduce} from './agents.mjs';

test('retry key arithmetic matches the delayed cache contract', () => {
  assert.deepEqual(parseRetryKey('7/60/-0.25'), { batch: 7, age: 60, margin: -0.25 });
  assert.deepEqual(expectedRetryMath(60000, '7/60/-0.25'), {
    bornBatch: 7,
    age: 60,
    margin: -0.25,
    dueBatch: 67,
    dueMs: 3600000,
    expiryMs: 3585000,
  });
});

test('actualCase recomputes witness path and ticket counts from the real engine', () => {
  const direct = investigate(3);
  assert.deepEqual(actualCase({ seed: 3 }), {
    seed: 3,
    path: direct.scenario.attempts.map(attempt => attempt.outcome),
    tickets: Object.values(direct.policies).map(policy => policy.metrics.ticketsCreated),
  });
});

test('audit rejects empty input', () => assert.throws(()=>auditText(''),/Empty input/));

test('late misses count only when the longer cache has expired',()=>{
  const pending=new Map();
  const cfg={interval:60000,last:1};
  const opened=['0/1/-0.25','0/1/0.25'];
  checkRetries({batch:0,data:{opened,results:[]}},cfg,pending);
  const results=opened.map(key=>({key,elapsedMs:75000,extra:1,safe:1}));
  const check=()=>checkRetries({batch:1,data:{opened:[],results}},cfg,pending);
  assert.deepEqual(check(),{total:2,late:1});
  assert.throws(check,/Unknown or repeated probe/);
});

test('fallback does not require a model name and tampered witnesses fail',()=>{
  const scan=sweep(1);
  const cases=reproduce(scan.examples,[
    {role:'triage',pick:'verifyManually',source:'tirion',model:'gpt-5.4'},
    {role:'challenge',pick:'duplicateTickets',source:'fallback'}
  ]);
  const check=()=>checkDecisions({batch:1,data:{cases}},'night-shift',scan,new Map());
  assert.equal(check(),1);
  cases[0].path=[];
  assert.throws(check,/Examiner path mismatch/);
});
