// The daily learning loop, pure: no reads, no writes, no model. From the traces of the usage adapter (see
// src/event-model/usage.mjs; here an event may also carry `error`, the message of a failed call, and any other `kind`)
// it keeps the same counts for every local day, raises the alerts a person reads first, carries a ledger of findings
// from one day to the next, and measures a fix once its window has passed.
//
// A day of counts: { calls, connects, accounts: [alias], tools: { tool: n }, errors: { gist: { n, accounts: [alias] } },
// kinds: { kind: n }, clients?: { client: n }, writes?: { alias: { written, removed } } }. A call may carry `client` (the
// assistant it came from); a `write` or `remove` event may carry `n`, how many things it wrote or removed (1 if not). Aliases only, as the adapter gives them: the history goes into git.
//
// A finding: { id, sign, title, status, seen: { first, last }, accounts?, regressed?, hypothesis?, verdict? }.
// sign is what it is seen by ('error:<gist>', 'tool:<name>', or a metric); status is open, deployed, measured or dropped.
// hypothesis: { metric, direction: 'up' | 'down', since, days, check }: the metric a fix should move, from its deploy day,
// over equal windows of `days` before and after; check is the first day the after window is complete.

const DAY_MS = 86400e3;
export const DEFAULTS = { minAccounts: 3, minEvents: 10, change: 0.2, drop: 0.5, minMedian: 4, dailyOf: 5, minWritten: 3 };
export const STATUSES = ['open', 'deployed', 'measured', 'dropped'];

const localDay = (at, timeZone) => new Date(at).toLocaleDateString('sv-SE', { timeZone });
export const shiftDay = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
// Numbers in a message are ids and counts (n12, d3 or 41), and a list of them is one; a list of one-letter ids at the
// end goes, closed or cut off by a server that truncates messages. Folded, the same failure reads as one gist.
// shortcut: every number folds, so two HTTP statuses in the same words read as one gist; keep them apart in the adapter if that matters.
export const gistOf = (message) => String(message).replace(/\s*\([A-Za-z]\d+(?:,\s*[A-Za-z]\d*)*\)?\.?\s*$/, '')
  .replace(/\b[A-Za-z]?\d+\b/g, 'N').replace(/N(?:, N)+/g, 'N').replace(/\s+/g, ' ').trim().slice(0, 100);
export const zeroDay = () => ({ calls: 0, connects: 0, accounts: [], tools: {}, errors: {}, kinds: {} });
const emptyDay = () => ({ calls: 0, connects: 0, accounts: new Set(), tools: {}, errors: {}, kinds: {}, clients: {}, writes: {} });
const bump = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };

const WRITES = { write: 'written', remove: 'removed' };
function countOther(d, account, e) {
  bump(d.kinds, e.kind);
  if (Object.hasOwn(WRITES, e.kind)) bump(d.writes[account] ||= { written: 0, removed: 0 }, WRITES[e.kind], Number(e.n) || 1);
}

function countEvent(d, account, e) {
  if (e.kind === 'connect') { d.connects++; return; }
  if (e.kind !== 'call') { countOther(d, account, e); return; }
  d.calls++;
  d.accounts.add(account);
  if (e.tool) bump(d.tools, e.tool);
  if (e.client) bump(d.clients, e.client);
  if (!e.error) return;
  const g = gistOf(e.error === true ? `${e.tool || 'call'} failed` : e.error);
  const err = (d.errors[g] ||= { n: 0, accounts: new Set() });
  err.n++;
  err.accounts.add(account);
}

const byAlias = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true });
function plainDay(d) {
  const errors = Object.fromEntries(Object.entries(d.errors).map(([g, e]) => [g, { n: e.n, accounts: [...e.accounts].sort(byAlias) }]));
  // Only when there are any: a day with none keeps the shape it always had.
  const extra = { ...(Object.keys(d.clients).length ? { clients: d.clients } : {}), ...(Object.keys(d.writes).length ? { writes: d.writes } : {}) };
  return { calls: d.calls, connects: d.connects, accounts: [...d.accounts].sort(byAlias), tools: d.tools, errors, kinds: d.kinds, ...extra };
}

/** @param {{ account: string, events?: any[] }[]} traces @param {string} timeZone */
export function dailyCounts(traces, timeZone) {
  const days = {};
  for (const t of traces) for (const e of t.events || []) countEvent(days[localDay(e.at, timeZone)] ||= emptyDay(), t.account, e);
  return Object.fromEntries(Object.entries(days).map(([k, d]) => [k, plainDay(d)]));
}

// Only the whole days of the read are stored: from the day after its first (which a window of windowDays read from now
// starts in the middle of) to yesterday. A whole day with no usage is stored as zeros, so it is a zero and not a gap.
/** @param {Record<string, any>} history @param {Record<string, any>} days @param {string} today @param {number | undefined} windowDays */
export function addDays(history, days, today, windowDays) {
  if (windowDays === undefined || !(windowDays > 1)) throw new Error('The adapter must say windowDays: how many days back it read.');
  const next = { ...history };
  for (let i = 1; i < windowDays; i++) { const d = shiftDay(today, -i); next[d] = days[d] || zeroDay(); }
  return Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b)));
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
const previous = (history, d, n) => Array.from({ length: n }, (_, i) => history[shiftDay(d, -(i + 1))]).filter(Boolean);

// What a person reads first about a day: errors never seen before it, a fall against the median of the 7 days before
// (only with 7 days and a median worth reading), accounts that called on most of those days and not on this one, and
// accounts that removed most of what they wrote.
/** @param {Record<string, any>} history @param {string} d @param {Partial<typeof DEFAULTS>} [given] */
export function alertsFor(history, d, given = {}) {
  const o = { ...DEFAULTS, ...given };
  const today = history[d];
  if (!today) return { newErrors: [], drops: [], stopped: [], removedWrites: [] };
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
  return { newErrors, drops, stopped, removedWrites: removedWrites([today, ...week.slice(0, 6)], o.minWritten) };
}

// Accounts that removed at least half of what they wrote over the last 7 days (the day and the 6 before): what the
// product wrote for them may be what they did not want kept. minWritten keeps one write and its undo out.
function removedWrites(days, minWritten) {
  const sum = {};
  for (const d of days) for (const [a, w] of Object.entries(d.writes || {})) {
    const s = (sum[a] ||= { written: 0, removed: 0 });
    s.written += w.written; s.removed += w.removed;
  }
  return Object.entries(sum).filter(([, s]) => s.written >= minWritten && s.removed * 2 >= s.written)
    .map(([account, s]) => ({ account, ...s })).sort((a, b) => byAlias(a.account, b.account));
}

// The days to read against the ledger: every stored day after the last one the history had, so a day nobody ran is
// still read; on a first run, or for a day asked for again, only that day.
export function ledgerDays(before, after, day) {
  const last = Object.keys(before).sort().at(-1);
  if (!last || day <= last) return [day];
  return Object.keys(after).filter((d) => d > last && d <= day).sort();
}

const nextId = (ledger) => `f${Math.max(0, ...ledger.map((f) => Number(String(f.id).slice(1)) || 0)) + 1}`;

// The errors of a day against the ledger. An error with no finding opens one; a finding seen again moves its last date;
// one seen after the day its fix went out (deployed or measured; that day mixes before and after) is a regression.
// A finding seen on day d: its dates only widen, and it regressed when d is after its fix went out.
function seenAgain(f, d, e) {
  const last = f.seen?.last || d;
  f.seen = { first: [f.seen?.first || d, d].sort()[0], last: [last, d].sort()[1] };
  if (d >= last) f.accounts = e.accounts.length;
  const back = (f.status === 'deployed' || f.status === 'measured') && (f.hypothesis?.since || '') < d;
  if (back) f.regressed = d;
  return back;
}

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
    if (seenAgain(f, d, e)) regressions.push(f);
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
function tooLittle(history, windows, o, sums) {
  if (!windows.every((w) => w.every((k) => history[k]))) return 'a day of a window is missing';
  const accounts = (w) => new Set(w.flatMap((k) => history[k].accounts)).size;
  if (Math.min(...windows.map(accounts)) < o.minAccounts) return `fewer than ${o.minAccounts} accounts in a window`;
  return sums(windows[0]) + sums(windows[1]) < o.minEvents ? `fewer than ${o.minEvents} events in both windows` : null;
}

/** @param {any} finding @param {Record<string, any>} history @param {Partial<typeof DEFAULTS>} [o] */
export function verdictOf(finding, history, o = {}) {
  const h = finding.hypothesis;
  const before = windowOf(shiftDay(h.since, -h.days), h.days);
  const after = windowOf(h.since, h.days);
  const last = shiftDay(h.since, h.days - 1);
  if (!history[last]) return null;
  const opts = { ...DEFAULTS, ...o };
  const sum = (w) => w.reduce((n, k) => n + metricOf(history[k], h.metric), 0);
  const why = tooLittle(history, [before, after], opts, sum);
  if (why) return { verdict: 'too little data', on: last, why };
  // Equal windows: the sums compare like the means, in whole numbers, so the edge of `change` is exact.
  const b = sum(before), a = sum(after);
  const moved = b === 0 ? a > 0 : Math.abs(a - b) >= opts.change * b - 1e-9;
  const up = a > b;
  const verdict = !moved ? 'same' : up === (h.direction === 'up') ? 'better' : 'worse';
  return { verdict, on: last, before: round(b / h.days), after: round(a / h.days), change: b === 0 ? null : round((a - b) / b) };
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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || !Number.isInteger(days) || days < 1) throw new Error('--since is the deploy day (YYYY-MM-DD) and --days a window of whole days.');
  const hypothesis = { metric, direction, since, days, check: shiftDay(since, days) };
  return ledger.map((f) => (f.id === id ? { ...f, status: 'deployed', hypothesis, verdict: undefined } : f));
}
