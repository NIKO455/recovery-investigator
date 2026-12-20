# Recovery Investigator

A ticket worker dies with no acknowledgement. Did the receiver commit the write? Run the same failure against three recovery policies and leave the on-call developer a reproducible counterexample.

[SonarQube Cloud](https://sonarcloud.io/dashboard?id=NIKO455_recovery-investigator) · [MIT](LICENSE) · Night Shift 2026

## Try it locally

Use Node.js 24.23 or later with npm and a fresh checkout.

```sh
npm ci
npm test
node replay.mjs 0
node replay.mjs 1
node shift.mjs demo
node verify.mjs demo
cat runs/demo.md
```

Seed 0 commits before losing the acknowledgement. A blind retry creates two tickets. Seed 1 crashes before commit. Blanket suppression reports success with zero tickets. Seed 3 exercises the stop for human review. The receiver is synthetic. This standalone investigation was inspired by [CrewAI issue 5802](https://github.com/crewAIInc/crewAI/issues/5802). It makes no claim about a particular upstream release or patch.

## Pull the plug

In a fresh checkout run `node shift.mjs demo & runner=$!` in Bash. After the scout checkpoint appears, use `kill -KILL "$runner"` during the five-second handoff. Run `node shift.mjs demo` again. Compare the reused checkpoint ID and digest with the first output. The demo has three batches, six-second ticks and no model requests. It writes to a separate database. A finished run re-exports its report. Use a fresh directory for another experiment.

## Overnight run

Configure the Tirion CLI with your provider locally, confirm `tirion --version`, then use one worker per checkout. Keep the machine awake. On Linux use the following commands.

```sh
mkdir -p .private
flock -n .private/shift.lock node shift.mjs
node verify.mjs
cat runs/night-shift.md
```

The 362 batches span at least 361 minutes. Restart with the same command after a process failure. Each round starts a new set of seeded failures and checks real elapsed time against any due receiver records. Short-lived deduplication entries expire 15 seconds before or after the intended retry. Probes mature after 1, 5, 30, 60, 180 and 360 minutes. A late worker can miss even the longer cache window. The experiment assumes consistent lookup and a single writer. It does not model concurrent writers or real production traffic.

| Omega process | Input and handoff |
|---|---|
| Scout | Exercises 5,000 seeds per batch. Counts duplicates, lost work and unresolved cases. Saves the first witness of each kind. |
| Reconciler | Opens local tickets, revisits due records and checks the durable ledger against blind replay. |
| Examiner | Uses the counts and delayed failures to prioritize regression witnesses and replays them. At seven checkpoints a Tirion triage pass and a second challenge pass choose distinct cases. Other rounds replay all three. |

The overnight configuration requests up to 14 model decisions in a normal run. Provider charges may apply. A missing CLI, timeout or invalid selection is marked as a fallback in the log. The model sees synthetic evidence and chooses from fixed metrics. Assertions and ticket writes stay deterministic. An interrupted model selection may be retried.

Omega stores artifacts under `.omega/`. SQLite records durable checkpoints and atomic receiver operations in `.private/`. Preserve both directories for recovery. Cached batches allow a crash between the receiver transaction and the Omega checkpoint. Avoid committing private state, credentials or raw model conversations.

## Inspect the evidence

The worker exports UTC events to `runs/night-shift.jsonl` and a Markdown report to `runs/night-shift.md`. Each stage includes an Omega process ID and SHA-256 digest of its JSON result. The verifier checks order, stage counts, artifact digests, probe completion, duration, gaps and report consistency. These checks detect inconsistencies. They do not independently authenticate the workstation clock. The report separates tickets requiring manual attention from silently dropped work.

## Tools and license

Tirion with GPT-5.4 built the original simulator, regression suite and initial evidence auditor and provides overnight triage. OpenAI Codex helped design and refine the engine, build the Omega integration, tests, report and verification, debug the auditor against the restart demo, and prepare the repository and demo. Future AGI Omega runs the agent processes. SonarQube Cloud analyzes main with its existing gate. Code is licensed under MIT.

## Release check

On Linux with Git at `/usr/bin/git`, run `node gate.mjs` after pushing main. The Omega gatekeeper reads public SonarQube Cloud results, matches the analyzed revision to local HEAD and blocks the evidence handoff on stale, unavailable or non-passing results. Review the local decision in `.private/sonar.json` for any failed conditions or open issues. The command has no permission to modify the gate or the source tree. Use `node verify.mjs && node gate.mjs` before publishing a completed overnight log and recheck the final revision after pushing it.

## Recompute the findings

[Watch the 78-second restart demonstration](https://youtu.be/99PAninCRJY). Run `node audit.mjs runs/demo.jsonl` after the short test. For a completed night use `node audit.mjs runs/night-shift.jsonl`. This second check regenerates every scout batch, replays the selected witnesses and compares each recorded retry with its expected cache expiry. It prints a Markdown digest of decisions and fallback counts. It makes no API calls. Use it alongside the timestamp and digest verifier.
