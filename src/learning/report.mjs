// What ohc learn says: a short summary on the terminal and a report in Markdown. Regressions first, because a finding
// that came back after its fix is the one nobody was looking for.

const waiting = (ledger, today) => ledger.filter((f) => f.status === 'deployed' && f.hypothesis).map((f) => `${f.id} ${f.title}: ${f.hypothesis.metric} ${f.hypothesis.direction}, measured from ${f.hypothesis.check}${f.hypothesis.check <= today ? ' (a day of its window is not in yet)' : ''}`);
const verdictLine = (f) => `${f.id} ${f.title}: ${f.verdict.verdict}${f.verdict.before !== undefined ? ` (${f.hypothesis.metric} ${f.verdict.before} → ${f.verdict.after} a day)` : ` (${f.verdict.why})`}`;
const open = (ledger) => ledger.filter((f) => f.status === 'open');

function lines(r) {
  const c = r.counts;
  const out = [];
  out.push(c ? `${r.day}: ${c.calls} calls from ${c.accounts.length} accounts, ${c.connects} connects, ${Object.values(c.errors).reduce((n, e) => n + e.n, 0)} errors.` : `${r.day}: no usage read for this day.`);
  for (const f of r.regressions) out.push(`REGRESSION ${f.id} ${f.title}: back on ${f.regressed} after its fix.`);
  for (const f of r.measured) out.push(`measured ${verdictLine(f)}`);
  for (const e of r.alerts.newErrors) out.push(`new error (${e.n}, ${e.accounts} account${e.accounts === 1 ? '' : 's'}): ${e.gist}`);
  for (const d of r.alerts.drops) out.push(`drop: ${d.metric} ${d.value} against a median of ${d.median} over the 7 days before`);
  if (r.alerts.stopped.length) out.push(`stopped calling after using it daily: ${r.alerts.stopped.join(', ')}`);
  if (r.alerts.removedWrites?.length) out.push(`removed most of what it wrote over 7 days: ${r.alerts.removedWrites.map((w) => `${w.account} (${w.written} written, ${w.removed} removed)`).join(', ')}`);
  return out;
}

const s = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const modelLine = (m) => (m.behind
  ? `event model is behind: ${s(m.commits.length, 'commit')} to the code since it changed${m.since ? ` on ${m.since}` : ''}; tools it never names: ${m.unknown.join(', ') || 'none'}. Update ${m.file} and commit it.`
  : `event model is up to date with the code and the usage (${m.file}).`);
const modelSection = (m) => (m ? ['## Event model', '', `- ${modelLine(m)}`, ...m.commits.map((c) => `  - ${c}`), ''] : []);

export function summary(r, file) {
  return [...(r.model ? [modelLine(r.model)] : []), ...lines(r), `${open(r.ledger).length} open findings, ${waiting(r.ledger, r.today).length} fixes waiting to be measured. Report: ${file}`];
}

export function reportText(r) {
  const c = r.counts;
  const rows = (o) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]).map(([t, n]) => `| ${t} | ${n} |`);
  const tools = rows(c?.tools), clients = rows(c?.clients);
  return [`# Usage of ${r.day}`, '', ...modelSection(r.model), ...lines(r).map((l) => `- ${l}`), '',
    '## Fixes waiting to be measured', '', ...(waiting(r.ledger, r.today).map((l) => `- ${l}`).join('\n') || '- None.').split('\n'), '',
    '## Open findings', '', ...(open(r.ledger).map((f) => `- ${f.id} ${f.title} (seen ${f.seen.first} to ${f.seen.last})`).join('\n') || '- None.').split('\n'), '',
    ...(tools.length ? ['## Calls by tool', '', '| tool | calls |', '|---|---|', ...tools, ''] : []),
    ...(clients.length ? ['## Calls by client', '', '| client | calls |', '|---|---|', ...clients, ''] : [])].join('\n');
}
