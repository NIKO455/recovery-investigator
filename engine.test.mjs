import test from 'node:test';
import assert from 'node:assert/strict';
import { investigate } from './engine.mjs';

test('investigate returns deterministic JSON-serializable reports', () => {
  const a = investigate(42);
  const b = investigate(42);
  assert.deepEqual(a, b);
  assert.deepEqual(JSON.parse(JSON.stringify(a)), a);
});

test('contract and scenario details are present', () => {
  const report = investigate(7);
  assert.equal(report.contract.input, 'nonnegative integer seed');
  assert.equal(report.scenario.seed, 7);
  assert.match(report.scenario.idempotencyKey, /^ticket-/);
  assert.equal(report.scenario.attempts.length >= 2, true);
});

test('reconciled policy keeps its safety guarantees for 5000 seeds', () => {
  let naiveDuplicateWitness = false;
  let suppressLostWorkWitness = false;

  for (let seed = 0; seed < 5000; seed += 1) {
    const report = investigate(seed);
    const naive = report.policies.naive_retry.metrics;
    const suppress = report.policies.suppress_all_duplicates.metrics;
    const reconciled = report.policies.evidence_driven_reconciliation.metrics;

    assert.equal(reconciled.falseSuccess, false, `seed ${seed}`);
    assert.equal(reconciled.duplicates, 0, `seed ${seed}`);
    assert.notEqual(reconciled.finalStatus, 'failed', `seed ${seed}`);

    if (naive.duplicates > 0 || naive.falseSuccess) {
      naiveDuplicateWitness = true;
    }
    if (suppress.lostWork > 0) {
      suppressLostWorkWitness = true;
    }
  }

  assert.equal(naiveDuplicateWitness, true);
  assert.equal(suppressLostWorkWitness, true);
});

test('invalid seeds throw exact contract error', () => {
  assert.throws(() => investigate(-1), /nonnegative integer/);
  assert.throws(() => investigate(1.5), /nonnegative integer/);
});
