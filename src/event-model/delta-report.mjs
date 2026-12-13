// The delta review as text: the markdown report and the short summary for the terminal. Aliases and counts only.
const list = (xs, none = '_none_') => (xs.length ? xs.join('\n') : none);

function neverSection(never) {
  const rows = (kind) => never.filter((s) => s.kind === kind).map((s) => `- **${s.id}** (${s.title}): never called ${s.dead.join(', ')}${s.silent ? '' : ' (the slice is used through its other tools)'}`
    + `${s.silent && s.events.length ? `; promised and not fired: ${s.events.join(', ')}` : ''}${s.golden ? `; ${s.golden} golden` : ''}${s.risk ? '; carries a risk nobody can observe' : ''}`);
  return [['golden and risk', 'Golden promises and a risk: tested and risky, and nobody triggers it'], ['golden', 'Golden promises: the tests prove something nobody triggers'],
    ['risk', 'A risk that cannot even be observed'], ['other', 'The rest']].flatMap(([kind, title]) => [`### ${title}`, '', list(rows(kind)), '']);
}

export function report(r) {
  const drift = r.drift;
  return [`# Event model delta · ${r.on}`, '', `Window: ${r.windowDays} days · ${r.calls} calls by ${r.accounts} accounts (aliases c1, c2...). Counts only: no emails, no content.`, '',
    '## 1. Promised and never fired', '', ...neverSection(r.never),
    '## 2. Real behaviour the model does not contemplate', '', '### Tools called that no slice lists', '',
    list(r.unmodelled.map((u) => `- **${u.tool}**: ${u.calls} calls, ${u.accounts} accounts`)), '', '### Sequences across accounts that are not a slice', '',
    list(r.pairs.map((p) => `- ${p.pair}: ${p.count} times, ${p.accounts} accounts`)), '',
    `## 3. Drift against the previous delta${drift.since ? ` (${drift.since})` : ''}`, '',
    drift.since ? `- Stopped firing: ${drift.stopped.join(', ') || 'none'}\n- Started firing: ${drift.started.join(', ') || 'none'}` : '_No previous delta to compare with._', '',
    '## 4. Fired by a single account', '', 'Fragile evidence: do not read these as alive.', '',
    list(r.single.map((e) => `- **${e.id}** (${e.slice}): ${e.calls} calls, only ${e.account}`)), '',
    '## 5. What to do', '', 'Suggestions only: this report never edits the model. For each finding, three things for a person to write.', '',
    ...r.suggestions.flatMap((s) => [`- ${s.about}`, `  - opportunity: ${s.opportunity}`, `  - promise: ${s.promise}`, `  - scenario: ${s.scenario}`]), ''].join('\n');
}

export function summary(r, outFile) {
  const silent = r.never.filter((s) => s.silent);
  const lines = [`Delta · ${r.on} · ${r.windowDays} days · ${r.calls} calls by ${r.accounts} accounts`,
    `  slices never fired: ${silent.length} (${silent.filter((s) => s.golden).length} with golden promises, ${silent.filter((s) => s.risk).length} with a risk) · slices used only in part: ${r.never.length - silent.length}`,
    `  unmodelled tools: ${r.unmodelled.map((u) => u.tool).join(', ') || 'none'} · uncovered sequences: ${r.pairs.length}`,
    r.drift.since ? `  against ${r.drift.since}: ${r.drift.stopped.length} events stopped firing, ${r.drift.started.length} started` : '  no previous delta to compare with',
    `  fired by one account only: ${r.single.map((e) => e.id).join(', ') || 'none'}`, `  report: ${outFile}`];
  return lines;
}
