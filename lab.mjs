import { investigate } from './engine.mjs';
import assert from 'node:assert/strict';

// Treat the receiver and its short-lived idempotency cache as separate evidence.
export function openWindow(db, batch, now, interval, last) {
  const put = db.prepare('INSERT OR IGNORE INTO probes VALUES(?,?,?,?,?)');
  const write = db.prepare('INSERT OR IGNORE INTO tickets VALUES(?,?,?)');
  const pending = [];
  for (const age of [1, 5, 30, 60, 180, 360]) {
    if (batch + age > last) continue;
    for (const margin of [-0.25, 0.25]) {
      const key = [batch, age, margin].join('/');
      const due = now + interval * age;
      put.run(key, now, due, due + interval * margin, batch);
      for (const policy of ['blind', 'lookup']) write.run(key, policy, 'original');
      pending.push(key);
    }
  }
  return pending;
}

export function reconcile(db, now) {
  const due = db.prepare('SELECT * FROM probes WHERE due<=? AND key NOT IN (SELECT key FROM findings) ORDER BY due,key').all(now);
  const find = db.prepare('SELECT count(*) AS n FROM tickets WHERE key=? AND policy=?');
  const retry = db.prepare("INSERT OR IGNORE INTO tickets VALUES(?,?,'retry')");
  const save = db.prepare('INSERT INTO findings VALUES(?,?,?,?)');
  return due.map(({key, born, expires}) => {
    // Lost acknowledgement. A replay creates a second ticket after cache expiry.
    if (now >= expires) retry.run(key, 'blind');
    if (!find.get(key, 'lookup').n) retry.run(key, 'lookup');
    const extra = find.get(key, 'blind').n - 1;
    const safe = find.get(key, 'lookup').n;
    assert.equal(safe, 1);
    save.run(key, now, extra, safe);
    return {key, elapsedMs: now-born, extra, safe};
  });
}

export function sweep(batch) {
  const start = batch * 5000;
  const counts = { duplicateTickets: 0, suppressedWrites: 0, verifyManually: 0 };
  const examples = {};
  for (let seed = start; seed < start + 5000; seed++) {
    const {policies: p} = investigate(seed);
    const safe = p.evidence_driven_reconciliation.metrics;
    assert.equal(safe.duplicates + safe.lostWork, 0);
    assert.equal(safe.falseSuccess, false);
    const values = {
      duplicateTickets: p.naive_retry.metrics.duplicates,
      suppressedWrites: p.suppress_all_duplicates.metrics.lostWork,
      verifyManually: Number(safe.humanReview)
    };
    for (const [key, value] of Object.entries(values)) {
      counts[key] += value;
      if (value) examples[key] ??= seed;
    }
  }
  return {start, end: start+4999, counts, examples};
}
