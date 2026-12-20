import test from 'node:test';
import assert from 'node:assert/strict';
import {ledger,transaction} from './storage.mjs';
import {openWindow,reconcile,sweep} from './lab.mjs';
import {prioritize,reproduce} from './agents.mjs';

test('cache lifetime brackets retry time and a second sweep cannot repeat side effects',()=>{
  const db=ledger(':memory:');
  const open=()=>openWindow(db,0,1000,100,1);
  assert.equal(open().length,2);
  open();
  assert.deepEqual(reconcile(db,1099),[]);
  const rows=reconcile(db,1100);
  assert.deepEqual(rows.map(r=>r.extra),[1,0]);
  assert.deepEqual(rows.map(r=>r.safe),[1,1]);
  assert.deepEqual(reconcile(db,1400),[]);
  db.close();
});

test('an interrupted transaction discards all writes',()=>{
  const db=ledger(':memory:');
  assert.throws(()=>transaction(db,()=>{
    openWindow(db,0,1000,100,1);
    throw new Error('interrupted');
  }),/interrupted/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM tickets').get().n,0);
  db.close();
});

test('baseline replays both counterexamples without model access',async ()=>{
  const scan=sweep(0);
  const found=reproduce(scan.examples,await prioritize(scan.counts,false));
  assert.deepEqual(found.map(c=>c.seed),[0,1,3]);
  assert.deepEqual(found[0].tickets,[2,1,1]);
  assert.deepEqual(found[1].tickets,[1,0,1]);
});
