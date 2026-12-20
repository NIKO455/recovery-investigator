const MAX_ATTEMPTS = 3;

function createPrng(seed) {
  let state = (seed >>> 0) + 0x9e3779b9;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rng, values) {
  return values[Math.floor(rng() * values.length)];
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function buildPlan(seed) {
  const rng = createPrng(seed);
  const key = `ticket-${seed.toString(36)}`;
  const profile = seed % 4;
  const capabilities = {
    lookupAvailable: profile !== 3,
  };

  if (profile === 0) {
    return {
      seed,
      key,
      capabilities,
      attempts: [
        { index: 0, outcome: 'committed_lost_ack', crashAfter: true, worker: 'worker-a' },
        { index: 1, outcome: 'committed_ack', crashAfter: false, worker: 'worker-b' },
      ],
    };
  }

  if (profile === 1) {
    return {
      seed,
      key,
      capabilities,
      attempts: [
        { index: 0, outcome: 'pre_commit_failure', crashAfter: true, worker: 'worker-a' },
        { index: 1, outcome: 'committed_ack', crashAfter: false, worker: 'worker-b' },
      ],
    };
  }

  const attemptCount = 2 + Math.floor(rng() * 2);
  const attempts = [];
  let commitSeen = false;

  for (let index = 0; index < attemptCount; index += 1) {
    let outcome;
    if (!commitSeen && index === attemptCount - 1) {
      outcome = pick(rng, ['committed_lost_ack', 'committed_ack']);
    } else {
      outcome = pick(rng, [
        'pre_commit_failure',
        'committed_lost_ack',
        'committed_ack',
        'lookup_unavailable',
      ]);
    }

    if (outcome === 'committed_ack' || outcome === 'committed_lost_ack') {
      commitSeen = true;
    }

    attempts.push({
      index,
      outcome,
      crashAfter: rng() > 0.55,
      worker: pick(rng, ['worker-a', 'worker-b']),
    });
  }

  return { seed, key, capabilities, attempts };
}

function classifyAttempt(attempt) {
  switch (attempt.outcome) {
    case "pre_commit_failure":
      return { committed: false, acknowledged: false, ambiguous: false, lookupUnavailable: false };
    case "committed_ack":
      return { committed: true, acknowledged: true, ambiguous: false, lookupUnavailable: false };
    case "committed_lost_ack":
      return { committed: true, acknowledged: false, ambiguous: true, lookupUnavailable: false };
    case "lookup_unavailable":
      return { committed: false, acknowledged: false, ambiguous: true, lookupUnavailable: true };
    default:
      throw new Error(`Unknown outcome: ${attempt.outcome}`);
  }
}

function createState(name, plan) {
  return {
    name,
    plan,
    ledger: [],
    lookups: 0,
    status: "unknown",
    verified: false,
    humanReview: false,
    trace: [],
  };
}

function appendTicket(state, reason) {
  const id = `${state.name}-${state.plan.key}-${state.ledger.length + 1}`;
  state.ledger.push({ id, key: state.plan.key, reason });
  return id;
}

function finalizeMetrics(state) {
  const duplicates = Math.max(0, state.ledger.length - 1);
  const lostWork = Number(state.ledger.length === 0 && !state.humanReview);
  return {
    ticketsCreated: state.ledger.length,
    duplicates,
    falseSuccess: state.status === 'success' && !state.verified,
    lostWork,
    humanReview: state.humanReview,
    finalStatus: state.status,
    verified: state.verified,
  };
}

function runNaive(plan) {
  const state = createState("naive", plan);

  for (const attempt of plan.attempts.slice(0, MAX_ATTEMPTS)) {
    const details = classifyAttempt(attempt);
    if (details.committed) {
      appendTicket(state, attempt.outcome);
    }
    state.trace.push({ step: attempt.index, event: attempt.outcome, worker: attempt.worker });
    if (details.acknowledged) {
      state.status = "success";
      state.verified = true;
      return { trace: state.trace, metrics: finalizeMetrics(state) };
    }
  }

  if (state.status !== "success") {
    state.status = "failed";
  }
  return { trace: state.trace, metrics: finalizeMetrics(state) };
}

function runSuppressAll(plan) {
  const state = createState("suppress", plan);
  const first = plan.attempts[0];
  const outcome = classifyAttempt(first);
  if (outcome.committed) appendTicket(state, first.outcome);
  state.trace.push({ event: first.outcome, worker: first.worker });
  state.verified = outcome.acknowledged;
  if (!state.verified) state.trace.push({event: 'prior_attempt_assumed_complete'});
  state.status = 'success';
  return { trace: state.trace, metrics: finalizeMetrics(state) };
}

function runReconciled(plan) {
  const state = createState('reconciled', plan);
  for (const attempt of plan.attempts) {
    const result = classifyAttempt(attempt);
    state.trace.push({event: attempt.outcome, worker: attempt.worker, crashAfter: attempt.crashAfter});
    if (result.committed) appendTicket(state, attempt.outcome);
    if (result.acknowledged && !attempt.crashAfter) {
      state.verified = true;
      break;
    }
    if (!result.ambiguous && !attempt.crashAfter) continue;
    if (!plan.capabilities.lookupAvailable || result.lookupUnavailable) break;
    const ticket = state.ledger.find(entry => entry.key === plan.key);
    state.trace.push({event: 'lookup', found: Boolean(ticket)});
    if (ticket) {
      state.verified = true;
      break;
    }
  }
  state.humanReview = !state.verified;
  state.status = state.verified ? 'success' : 'pending_human_review';
  return { trace: state.trace, metrics: finalizeMetrics(state) };
}

export function investigate(seed) {
  if (!Number.isSafeInteger(seed) || seed < 0) {
    throw new TypeError("investigate(seed) requires a nonnegative integer");
  }

  const plan = buildPlan(seed);
  const naive = runNaive(plan);
  const suppressAll = runSuppressAll(plan);
  const reconciled = runReconciled(plan);

  return clone({
    contract: {
      input: "nonnegative integer seed",
      output: "JSON-serializable scenario report with deterministic trace and per-policy metrics",
      policies: ["naive_retry", "suppress_all_duplicates", "evidence_driven_reconciliation"],
      guarantees: [
        "reconciled policy never reports success unless verified",
        "reconciled policy creates at most one ticket",
        "reconciled policy never silently drops work; unresolved outcomes stay pending",
      ],
    },
    scenario: {
      seed: plan.seed,
      idempotencyKey: plan.key,
      capabilities: plan.capabilities,
      attempts: plan.attempts,
    },
    policies: {
      naive_retry: naive,
      suppress_all_duplicates: suppressAll,
      evidence_driven_reconciliation: reconciled,
    },
  });
}
