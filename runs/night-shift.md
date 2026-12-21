# Recovery Investigator | Morning report

**Overnight investigation**

2026-12-20T16:48:56.497Z to 2026-12-20T22:50:37.511Z (361.68 minutes)

362 of 362 batches scanned, 1810000 synthetic scenarios.

## Decision

Check the ticket ledger by operation key before replaying a write.
Hold an ambiguous outcome for review if the ledger cannot answer.

| Strategy | Failure or intervention | Count |
|---|---|---:|
| Blind retry | Extra tickets | 636709 |
| Suppress retry | Missing tickets | 904937 |
| Reconcile | Needs human review | 503171 |

## Delayed retries

Receiver keys expire a quarter tick before or after the planned retry.
One tick is one minute.

| Ticks | Checks | Longest wait (s) | Blind extras | Lookup extras |
|---:|---:|---:|---:|---:|
| 1 | 722 | 60.11 | 361 | 0 |
| 5 | 714 | 300.52 | 357 | 0 |
| 30 | 664 | 1802.95 | 332 | 0 |
| 60 | 604 | 3605.80 | 302 | 0 |
| 180 | 364 | 10814.89 | 182 | 0 |
| 360 | 4 | 21622.91 | 4 | 0 |

## Replay

Ticket counts follow blind retry, suppression and reconciliation.

- duplicateTickets → `node replay.mjs 0` → 2 / 1 / 1
- suppressedWrites → `node replay.mjs 1` → 1 / 0 / 1
- verifyManually → `node replay.mjs 3` → 1 / 0 / 0

## Model-selected checks

- triage (tirion) → verifyManually → seed 5006
- challenge (tirion) → suppressedWrites → seed 5001
- triage (tirion) → verifyManually → seed 300007
- challenge (tirion) → suppressedWrites → seed 300001
- triage (tirion) → suppressedWrites → seed 600001
- challenge (tirion) → verifyManually → seed 600003
- triage (tirion) → suppressedWrites → seed 900001
- challenge (tirion) → verifyManually → seed 900002
- triage (tirion) → verifyManually → seed 1200003
- challenge (tirion) → suppressedWrites → seed 1200001
- triage (tirion) → verifyManually → seed 1500007
- challenge (tirion) → suppressedWrites → seed 1500001
- triage (tirion) → verifyManually → seed 1805002
- challenge (tirion) → suppressedWrites → seed 1805001

Only local synthetic tickets were used. Results assume a consistent, authoritative receiver lookup.
