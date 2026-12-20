import test from 'node:test';
import assert from 'node:assert/strict';
import { investigate } from './engine.mjs';

test('seed 0 locks down the committed-lost-ack crash window for every policy', () => {
  const report = investigate(0);

  assert.deepEqual(
    Object.fromEntries(
      Object.entries(report.policies).map(([name, policy]) => [name, policy.metrics.ticketsCreated]),
    ),
    {
      naive_retry: 2,
      suppress_all_duplicates: 1,
      evidence_driven_reconciliation: 1,
    },
  );
});

test('seed 1 locks down the pre-commit crash window for every policy', () => {
  const report = investigate(1);

  assert.deepEqual(
    Object.fromEntries(
      Object.entries(report.policies).map(([name, policy]) => [name, policy.metrics.ticketsCreated]),
    ),
    {
      naive_retry: 1,
      suppress_all_duplicates: 0,
      evidence_driven_reconciliation: 1,
    },
  );
});

test('blind lookup asks for review and stops before retrying an ambiguous write', () => {
  const report = investigate(3);
  const reconciled = report.policies.evidence_driven_reconciliation;

  assert.equal(report.scenario.capabilities.lookupAvailable, false);
  assert.equal(report.scenario.attempts[0].outcome, 'lookup_unavailable');
  assert.deepEqual(reconciled.trace, [
    { event: 'lookup_unavailable', worker: 'worker-b', crashAfter: true },
  ]);
  assert.equal(reconciled.metrics.humanReview, true);
  assert.equal(reconciled.metrics.finalStatus, 'pending_human_review');
  assert.equal(reconciled.metrics.ticketsCreated, 0);
  assert.equal(
    reconciled.trace.some((entry) => entry.event === 'lookup'),
    false,
  );
  assert.equal(report.scenario.attempts.length > reconciled.trace.length, true);
});
