export function report(events, name, last) {
  const stages = stage => events.filter(e=>e.stage===stage);
  const scans = stages('scout');
  const findings = stages('reconciler').flatMap(e=>e.data.results);
  const sum = field => scans.reduce((n,e)=>n+e.data.counts[field],0);
  const cases = stages('examiner').flatMap(e=>e.data.cases);
  const range = events.at(-1).stamp;
  const minutes = (Date.parse(range)-Date.parse(events[0].stamp))/60000;
  const lines = [
    '# Recovery Investigator | Morning report', '',
    name === 'demo' ? '**Short restart demo**' : '**Overnight investigation**',
    '', events[0].stamp+' to '+range+' ('+minutes.toFixed(2)+' minutes)',
    '',scans.length+' of '+(last+1)+' batches scanned, '+scans.length*5000+' synthetic scenarios.',
    '', '## Decision', '',
    'Check the ticket ledger by operation key before replaying a write.',
    'Hold an ambiguous outcome for review if the ledger cannot answer.', '',
    '| Strategy | Failure or intervention | Count |','|---|---|---:|',
    '| Blind retry | Extra tickets | '+sum('duplicateTickets')+' |',
    '| Suppress retry | Missing tickets | '+sum('suppressedWrites')+' |',
    '| Reconcile | Needs human review | '+sum('verifyManually')+' |',
    '', '## Delayed retries', '',
    'Receiver keys expire a quarter tick before or after the planned retry.',
    'One tick is '+(name==='demo'?'six seconds.':'one minute.'),'',
    '| Ticks | Checks | Longest wait (s) | Blind extras | Lookup extras |','|---:|---:|---:|---:|---:|'
  ];
  for (const age of [1,5,30,60,180,360]) {
    const rows = findings.filter(r=>Number(r.key.split('/')[1])===age);
    if (rows.length) lines.push('| '+[age,rows.length,(Math.max(...rows.map(r=>r.elapsedMs))/1000).toFixed(2),
      rows.reduce((n,r)=>n+r.extra,0),rows.reduce((n,r)=>n+r.safe-1,0)].join(' | ')+' |');
  }
  lines.push('', '## Replay', '', 'Ticket counts follow blind retry, suppression and reconciliation.', '');
  for (const key of new Set(cases.map(c=>c.pick))) {
    const item = cases.find(c=>c.pick===key);
    lines.push('- '+key+' → `node replay.mjs '+item.seed+'` → '+item.tickets.join(' / '));
  }
  lines.push('', '## Model-selected checks','');
  for (const c of cases.filter(c=>c.role)) lines.push('- '+c.role+' ('+c.source+') → '+c.pick+' → seed '+c.seed);
  lines.push('', 'Only local synthetic tickets were used. Results assume a consistent, authoritative receiver lookup.', '');
  return lines.join('\n');
}
