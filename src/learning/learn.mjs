// The daily learning loop, pure: no reads, no writes, no model. From the traces of the usage adapter (see
// src/event-model/usage.mjs; here an event may also carry `error`, the message of a failed call, and any other `kind`)
// it keeps the same counts for every local day, raises the alerts a person reads first, carries a ledger of findings
// from one day to the next, and measures a fix once its window has passed.
//
// A day of counts: { calls, connects, accounts: [alias], tools: { tool: n }, errors: { gist: { n, accounts: [alias] } },
// kinds: { kind: n } }. Aliases only, as the adapter gives them: the history goes into git.
//
// A finding: { id, sign, title, status, seen: { first, last }, accounts?, regressed?, hypothesis?, verdict? }.
// sign is what it is seen by ('error:<gist>', 'tool:<name>', or a metric); status is open, deployed, measured or dropped.
// hypothesis: { metric, direction: 'up' | 'down', since, days, check }: the metric a fix should move, from its deploy day,
// over equal windows of `days` before and after; check is the first day the after window is complete.

const DAY_MS = 86400e3;
export const DEFAULTS = { minAccounts: 3, change: 0.2, drop: 0.5, minMedian: 4, dailyOf: 5 };
export const STATUSES = ['open', 'deployed', 'measured', 'dropped'];

const localDay = (at, timeZone) => new Date(at).toLocaleDateString('sv-SE', { timeZone });
export const shiftDay = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
// Numbers in a message are ids and counts (n12, d3 or 41), and a list of them is one; a list of ids at the end goes, closed or cut off by a server that truncates messages. Folded, the same failure reads as one gist.
export const gistOf = (message) => String(message).replace(/\b[A-Za-z]?\d+\b/g, 'N').replace(/N(?:, N)+/g, 'N').replace(/\s+/g, ' ').trim()
  .replace(/\s*\(N\)?\.?$/, '').slice(0, 100);
const emptyDay = () => ({ calls: 0, connects: 0, accounts: new Set(), tools: {}, errors: {}, kinds: {} });
const bump = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };

function countEvent(d, account, e) {
  if (e.kind === 'connect') { d.connects++; return; }
  if (e.kind !== 'call') { bump(d.kinds, e.kind); return; }
  d.calls++;
  d.accounts.add(account);
  if (e.tool) bump(d.tools, e.tool);
  if (!e.error) return;
  const g = gistOf(e.error === true ? `${e.tool || 'call'} failed` : e.error);
  const err = (d.errors[g] ||= { n: 0, accounts: new Set() });
  err.n++;
  err.accounts.add(account);
}

const byAlias = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true });
function plainDay(d) {
  const errors = Object.fromEntries(Object.entries(d.errors).map(([g, e]) => [g, { n: e.n, accounts: [...e.accounts].sort(byAlias) }]));
  return { calls: d.calls, connects: d.connects, accounts: [...d.accounts].sort(byAlias), tools: d.tools, errors, kinds: d.kinds };
}

/** @param {{ account: string, events?: any[] }[]} traces @param {string} timeZone */
export function dailyCounts(traces, timeZone) {
  const days = {};
  for (const t of traces) for (const e of t.events || []) countEvent(days[localDay(e.at, timeZone)] ||= emptyDay(), t.account, e);
  return Object.fromEntries(Object.entries(days).map(([k, d]) => [k, plainDay(d)]));
}

// New days overwrite old ones (a later read sees the whole day); the day still running is never stored.
export function addDays(history, days, today) {
  const next = { ...history };
  for (const [d, counts] of Object.entries(days)) if (d < today) next[d] = counts;
  return Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b)));
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
const previous = (history, d, n) => Array.from({ length: n }, (_, i) => history[shiftDay(d, -(i + 1))]).filter(Boolean);

// What a person reads first about a day: errors never seen before it, a fall against the median of the 7 days before
// (only with 7 days and a median worth reading), and accounts that called on most of those days and not on this one.
/** @param {Record<string, any>} history @param {string} d @param {Partial<typeof DEFAULTS>} [given] */
export function alertsFor(history, d, given = {}) {
  const o = { ...DEFAULTS, ...given };
  const today = history[d];
  if (!today) return { newErrors: [], drops: [], stopped: [] };
  const earlier = Object.entries(history).filter(([k]) => k < d).map(([, v]) => v);
  const seen = new Set(earlier.flatMap((x) => Object.keys(x.errors || {})));
  const newErrors = Object.entries(today.errors).filter(([g]) => !seen.has(g)).map(([gist, e]) => ({ gist, n: e.n, accounts: e.accounts.length }));
  const week = previous(history, d, 7);
  const drops = [];
  if (week.length === 7) {
    for (const metric of ['calls', 'accounts']) {
      const m = median(week.map((x) => metricOf(x, metric)));
      const value = metricOf(today, metric);
      if (m >= o.minMedian && value < m * o.drop) drops.push({ metric, value, median: m });
    }
  }
  const daysOf = (a) => week.filter((x) => x.accounts.includes(a)).length;
  const stopped = [...new Set(week.flatMap((x) => x.accounts))].filter((a) => daysOf(a) >= o.dailyOf && !today.accounts.includes(a)).sort(byAlias);
  return { newErrors, drops, stopped };
}

const nextId = (ledger) => `f${Math.max(0, ...ledger.map((f) => Number(String(f.id).slice(1)) || 0)) + 1}`;

// The errors of a day against the ledger. An error with no finding opens one; a finding seen again moves its last date;
// one seen on or after the day its fix went out (deployed or measured) is a regression, marked with the day it came back.
export function updateLedger(ledger, today, d) {
  const next = ledger.map((f) => ({ ...f }));
  const opened = [], regressions = [];
  for (const [gist, e] of Object.entries(today?.errors || {})) {
    const sign = `error:${gist}`;
    let f = next.find((x) => x.sign === sign);
    if (!f) {
      f = { id: nextId(next), sign, title: gist, status: 'open', seen: { first: d, last: d }, accounts: e.accounts.length };
      next.push(f);
      opened.push(f);
      continue;
    }
    f.seen = { first: f.seen?.first || d, last: d };
    f.accounts = e.accounts.length;
    const out = (f.status === 'deployed' || f.status === 'measured') && (f.hypothesis?.since || '') <= d;
    if (out) { f.regressed = d; regressions.push(f); }
  }
  return { ledger: next, opened, regressions };
}

// One number of a day. A metric is calls, connects, accounts (distinct callers), errors, or tool:, error:, kind: a name.
const PLAIN = { calls: (d) => d.calls, connects: (d) => d.connects, accounts: (d) => d.accounts.length,
  errors: (d) => Object.values(d.errors).reduce((n, e) => n + e.n, 0) };
const NAMED = { tool: (d, name) => d.tools[name] || 0, error: (d, name) => d.errors[name]?.n || 0, kind: (d, name) => d.kinds?.[name] || 0 };
export function metricOf(d, metric) {
  const [kind, ...rest] = metric.split(':');
  const name = rest.join(':');
  const read = name ? Object.hasOwn(NAMED, kind) && NAMED[kind] : Object.hasOwn(PLAIN, kind) && PLAIN[kind];
  if (read) return read(d, name);
  throw new Error(`Unknown metric «${metric}»: calls, connects, accounts, errors, tool:<name>, error:<gist> or kind:<name>.`);
}

const windowOf = (from, days) => Array.from({ length: days }, (_, i) => shiftDay(from, i));

// A fix against its hypothesis, in equal windows before and after its deploy day. null while the after window is not
// complete; "too little data" when a day is missing or fewer than minAccounts accounts called in either window.
function tooLittle(history, windows, minAccounts) {
  if (!windows.every((w) => w.every((k) => history[k]))) return 'a day of a window is missing';
  const accounts = (w) => new Set(w.flatMap((k) => history[k].accounts)).size;
  return Math.min(...windows.map(accounts)) < minAccounts ? `fewer than ${minAccounts} accounts in a window` : null;
}

/** @param {any} finding @param {Record<string, any>} history @param {Partial<typeof DEFAULTS>} [o] */
export function verdictOf(finding, history, o = {}) {
  const h = finding.hypothesis;
  const before = windowOf(shiftDay(h.since, -h.days), h.days);
  const after = windowOf(h.since, h.days);
  const last = shiftDay(h.since, h.days - 1);
  if (!history[last]) return null;
  const opts = { ...DEFAULTS, ...o };
  const why = tooLittle(history, [before, after], opts.minAccounts);
  if (why) return { verdict: 'too little data', on: last, why };
  const mean = (w) => w.reduce((n, k) => n + metricOf(history[k], h.metric), 0) / w.length;
  const b = mean(before), a = mean(after);
  const change = b === 0 ? (a === 0 ? 0 : 1) : (a - b) / b;
  const signed = h.direction === 'down' ? -change : change;
  const verdict = Math.abs(change) < opts.change ? 'same' : signed > 0 ? 'better' : 'worse';
  return { verdict, on: last, before: round(b), after: round(a), change: round(change) };
}
const round = (x) => Math.round(x * 100) / 100;

// Every deployed fix whose window has closed gets its verdict and becomes measured; "too little data" is a verdict too.
/** @param {any[]} ledger @param {Record<string, any>} history @param {Partial<typeof DEFAULTS>} [o] */
export function measureMatured(ledger, history, o = {}) {
  const measured = [];
  const next = ledger.map((f) => {
    if (f.status !== 'deployed' || !f.hypothesis) return f;
    const v = verdictOf(f, history, o);
    if (!v) return f;
    const done = { ...f, status: 'measured', verdict: v };
    measured.push(done);
    return done;
  });
  return { ledger: next, measured };
}

/** @param {any[]} ledger @param {{ id: string, metric: string, direction: string, since: string, days: number }} h */
export function expect(ledger, { id, metric, direction, since, days }) {
  if (!ledger.some((f) => f.id === id)) throw new Error(`No finding ${id} in the ledger.`);
  metricOf({ calls: 0, connects: 0, accounts: [], tools: {}, errors: {}, kinds: {} }, metric);
  if (!['up', 'down'].includes(direction)) throw new Error('--direction is up or down: where the metric should go.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || !(days > 0)) throw new Error('--since is the deploy day (YYYY-MM-DD) and --days a window of whole days.');
  const hypothesis = { metric, direction, since, days, check: shiftDay(since, days) };
  return ledger.map((f) => (f.id === id ? { ...f, status: 'deployed', hypothesis, verdict: undefined } : f));
}
