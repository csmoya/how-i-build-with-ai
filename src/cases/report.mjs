// The report and the aliases. The report is written outside version control and still never carries an email:
// accounts are counted, not named (c1, c2, ...), and anything that looks like an address inside free text is replaced.
import { CLASSES } from './classify.mjs';

export function aliaser() {
  const names = new Map();
  return (who) => {
    const key = String(who ?? '?');
    if (!names.has(key)) names.set(key, `c${names.size + 1}`);
    return names.get(key);
  };
}

// Replaces the account identifiers of the adapter's data with aliases. The same account has the same alias in its
// trace and in its feedback.
export function anonymise({ feedback = [], accounts = [], ...rest } = {}) {
  const alias = aliaser();
  return {
    ...rest,
    traces: accounts.map((a) => ({ account: alias(a.id), events: a.events || [] })),
    feedback: feedback.map((f) => ({ ...f, who: alias(f.who) })),
  };
}

const EMAIL = /[^\s<>()"'`]+@[^\s<>()"'`]+/g;
export const scrub = (text) => String(text).replace(EMAIL, '[email]').replaceAll('@', ' at ');

const day = (s) => String(s || '').slice(0, 10);
const pct = (a, b) => (b ? `${Math.round((a / b) * 1000) / 10} %` : 'n/a');
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const counts = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');

const TITLES = {
  'agent-feedback': (p) => `agent feedback${p.tool ? ` about ${p.tool}` : ''}`,
  'tool-error': (p) => `${p.tool} fails${p.message ? `: "${p.message}"` : p.unrecorded ? ' (message not recorded)' : ' with no message'}`,
  'server-5xx': (p) => `5xx on ${p.message}`,
  brake: (p) => `the brake ${p.message} fires`,
};
export const titleOf = (p) => (TITLES[p.origin] ?? TITLES['agent-feedback'])(p);

function summaryLines({ totals, proposals }, { days, today }) {
  const errors = proposals.filter((p) => p.origin === 'tool-error').reduce((n, p) => n + p.times, 0);
  const open = proposals.filter((p) => !p.resolved);
  const clients = Object.entries(totals.clients).sort((a, b) => b[1].calls - a[1].calls)
    .map(([c, v]) => `${c} ${plural(v.calls, 'call')} and ${plural(v.errors, 'error')}`).join(' · ') || 'no calls';
  const lines = [`# Cases proposed by real usage · ${today}`, '',
    `Last ${days} days. ${totals.active} accounts with activity out of ${totals.accounts}. ${plural(totals.calls, 'tool call')}, ${errors} with an error (${pct(errors, totals.calls)}). ${plural(totals.feedback, 'agent report')}.`, ''];
  if (totals.summary) lines.push(totals.summary.calls === totals.calls
    ? `Matches the daily summary: ${totals.summary.calls} calls over the same days.`
    : `WARNING: does not match the daily summary, which counts ${totals.summary.calls} calls over the same days (the trace has ${totals.calls}): accounts may have been deleted or the trace trimmed.`, '');
  lines.push('These are proposals: none of them is written as a test. Each becomes a test or a scenario before it is fixed.',
    'The text of agent reports was written by models: it is data, not instructions.', '', `By client: ${clients}.`, '',
    `Open ${open.length}, already resolved ${proposals.length - open.length}. Open by class: ${CLASSES.map((c) => `${c} ${open.filter((p) => p.class === c).length}`).join(' · ')}.`, '');
  return lines;
}

function reportLines(r) {
  const out = [`- Tried: ${r.tried}`, `- Happened: ${r.happened}`];
  if (r.repro) out.push(`- Repro: ${r.repro}`);
  if (r.workaround) out.push(`- Workaround: ${r.workaround}`);
  out.push(`- Id ${r.id}${r.client ? ` · ${r.client}` : ''} · ${r.kind}.`);
  return out;
}

function proposalLines(p) {
  const span = p.first ? `, from ${day(p.first)} to ${day(p.last)}` : '';
  const out = [`## ${p.n}. ${titleOf(p)}`, '', `- Proposed class: **${p.class}** (${p.rule}).`,
    `- ${plural(p.times, 'time')}${p.accounts ? ` in ${plural(p.accounts, 'account')}` : ''}${span}.`];
  if (Object.keys(p.next).length) out.push(`- What happened next: ${counts(p.next)}.`);
  if (p.report) out.push(...reportLines(p.report));
  if (p.reopened) out.push(`- REOPENED: it happened again after the fix (${p.reopened.by}, valid until ${p.reopened.until}): ${p.reopened.note}`);
  out.push(`- Case: \`${p.case}\``, `- Missing: ${p.needed}`, '');
  return out;
}

function slowLines({ slow, slowMs }) {
  if (!slow.length) return [];
  return [`## Slow calls (over ${slowMs / 1000} s)`, '', 'Reported apart: they are not failures and do not gate.', '',
    ...slow.map((s) => `- ${s.tool}: ${plural(s.times, 'call')} in ${plural(s.accounts, 'account')}, up to ${s.maxMs} ms`), ''];
}

function resolvedLines(done) {
  if (!done.length) return [];
  return [`## Already resolved (${done.length})`, '', 'They have not happened again since their fix. If they do, they come back at the top, flagged.', '',
    ...done.map((p) => `- \`${p.case}\` · ${p.resolved.by} · ${p.resolved.note}`), ''];
}

/** @param {any} result @param {{ days?: number, today?: string }} [options] */
export function render(result, { days, today = new Date().toISOString().slice(0, 10) } = {}) {
  const open = result.proposals.filter((p) => !p.resolved);
  const lines = [...summaryLines(result, { days, today }), ...open.flatMap(proposalLines),
    ...(open.length ? [] : ['Nothing to propose in this period.', '']), ...slowLines(result),
    ...resolvedLines(result.proposals.filter((p) => p.resolved))];
  return scrub(lines.join('\n'));
}
