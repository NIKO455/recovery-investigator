import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { investigate } from './engine.mjs';

const options = ['duplicateTickets','suppressedWrites','verifyManually'];
const prompts = {
  triage: 'Prioritize the highest risk user impact given both delayed and immediate failures.',
  challenge: 'As an independent skeptic, choose a different failure class from the priority to test for blind spots.'
};

async function choose(role, evidence, fallback) {
  const prompt = [
    'Analyze a synthetic ticket retry experiment. No tools. Use only these measurements.',
    'duplicateTickets counts excess writes on retry, suppressedWrites counts skipped work,',
    'verifyManually counts ambiguous outcomes with no proof of success. Delayed extra means a cache expired.',
    JSON.stringify(evidence), prompts[role],
    'Return only the selected metric name from ' + options.join(', ')
  ].join(' ');
  try {
    const {stdout, stderr} = await promisify(execFile)('tirion', [
      '--mode','ask','--no-subagents','--no-memory-auto-save','--max-model-requests','1',
      '--max-output-tokens','900','--timeout','35','--prompt-permission-mode','fail-on-ask','--prompt',prompt
    ], {timeout:40000});
    const pick = stdout.trim();
    if (options.includes(pick) && pick !== evidence.priority) {
      return {role, pick, source:'tirion', model:stderr.match(/gpt-[\w.-]+/)?.[0] ?? 'configured'};
    }
  } catch {
    // Never copy raw CLI diagnostics into public evidence.
  }
  return {role, pick:fallback, source:'fallback'};
}

export async function prioritize(evidence, useAI) {
  if (!useAI) return options.map(pick=>({pick, source:'baseline'}));
  const first = await choose('triage', evidence, options[0]);
  const other = options.find(name => name !== first.pick);
  const second = await choose('challenge', {...evidence,priority:first.pick}, other);
  return [first, second];
}

export function reproduce(examples, decisions) {
  return decisions.map(decision => {
    const seed = examples[decision.pick];
    const {scenario, policies} = investigate(seed);
    const tickets = Object.values(policies).map(p=>p.metrics.ticketsCreated);
    return {...decision, seed, path:scenario.attempts.map(a=>a.outcome), tickets};
  });
}
