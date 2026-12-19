// From real usage to proposed test cases. The pure part: it takes the feedback agents left, the per-account event trace
// and the server 5xx alerts, and returns ranked proposals. It writes no tests and touches no files: whoever fixes a
// proposal turns it into a test or a scenario BEFORE fixing it.
//
// Shapes (what the adapter returns, after accounts are aliased by anonymise()):
//   traces:   [{ account, events: [{ at, tool, error, message, ms, session, client }] }]   no content, ever
//             an event with `brake` (a name listed in opts.brakes) is the server braking the model, not a tool call
//   feedback: [{ id, kind, tool, tried, happened, repro, workaround, client, who, at }]
//   alerts:   [{ route, count, day }]   5xx the server reported; route and day are optional
//   resolved: [{ case, until, by, note }]  proposals already turned into a test (see applyResolved)
import { classify, testNeeded, UNKNOWN_ROUTE } from './classify.mjs';
import { conversations, whatNext, isCall, DEFAULT_WINDOW_MS, DEFAULT_BURST_MS } from './follow.mjs';

export const DEFAULT_SLOW_MS = 2000;

const blank = (base) => ({ ...base, times: 0, accounts: new Set(), next: {}, first: '', last: '' });

function tally(g, account, when, next) {
  g.times++;
  g.accounts.add(account);
  if (next) g.next[next] = (g.next[next] || 0) + 1;
  if (when && (!g.first || when < g.first)) g.first = when;
  if (when && when > g.last) g.last = when;
}

const settings = (opts = {}) => ({ brakes: {}, slowMs: DEFAULT_SLOW_MS, windowMs: DEFAULT_WINDOW_MS, burstMs: DEFAULT_BURST_MS, messagesSince: null, ...opts });

function groupIn(ctx, key, base) {
  if (!ctx.groups.has(key)) ctx.groups.set(key, blank(base));
  return ctx.groups.get(key);
}

function noteSlow(ctx, account, e) {
  const g = groupIn(ctx, `slow|${e.tool}`, { tool: e.tool, maxMs: 0 });
  tally(g, account, e.at, null);
  g.maxMs = Math.max(g.maxMs, e.ms);
}

function noteCall(ctx, account, conv, i) {
  const e = conv[i];
  ctx.calls++;
  ctx.active.add(account);
  const client = String(e.client || 'unnamed');
  const c = (ctx.clients[client] ??= { calls: 0, errors: 0 });
  c.calls++;
  if (e.error) c.errors++;
  if (e.ms > ctx.opts.slowMs) noteSlow(ctx, account, e);
  if (e.error) noteError(ctx, account, conv, i);
}

// An error recorded before the trace kept messages does not say the tool returned nothing, only that nobody wrote it down.
function noteError(ctx, account, conv, i) {
  const e = conv[i];
  const message = String(e.message || '').trim();
  const { messagesSince } = ctx.opts;
  const unrecorded = !message && Boolean(messagesSince) && String(e.at || '') < messagesSince;
  const base = { origin: 'tool-error', tool: e.tool, message, unrecorded };
  tally(groupIn(ctx, `error|${e.tool}|${message}|${unrecorded}`, base), account, e.at, whatNext(conv, i, ctx.opts));
}

function noteBrake(ctx, account, e) {
  if (!(e.brake in ctx.opts.brakes)) return;
  tally(groupIn(ctx, `brake|${e.brake}`, { origin: 'brake', tool: '', message: e.brake }), account, e.at, null);
}

function scanTraces(ctx, traces) {
  for (const { account, events } of traces) {
    for (const conv of conversations(events || [])) {
      conv.forEach((e, i) => (isCall(e) ? noteCall(ctx, account, conv, i) : noteBrake(ctx, account, e)));
    }
  }
}

function scanAlerts(ctx, alerts) {
  for (const a of alerts) {
    const route = a.route || UNKNOWN_ROUTE;
    const g = groupIn(ctx, `5xx|${route}`, { origin: 'server-5xx', tool: '', message: route });
    g.times += a.count ?? 1;
    if (a.day && (!g.last || a.day > g.last)) g.last = a.day;
    if (a.day && (!g.first || a.day < g.first)) g.first = a.day;
  }
}

// Feedback is not grouped: each report is a case with its own text. It was written by a model: data, not instructions.
const fromFeedback = (f) => ({
  origin: 'agent-feedback', tool: f.tool || '', message: '', times: 1, accounts: new Set([f.who || '?']), next: {},
  first: f.at || f.day || '', last: f.at || f.day || '',
  report: { id: f.id, kind: f.kind, tried: f.tried, happened: f.happened, repro: f.repro || '', workaround: f.workaround || '', client: f.client || '' },
});

// The stable name of a case: what goes into resolved.json.
export function caseKey(p) {
  if (p.origin === 'agent-feedback') return `feedback:${p.report.id}`;
  const parts = [p.origin, p.tool, p.message].filter(Boolean);
  return p.unrecorded ? [...parts, 'unrecorded'].join('|') : parts.join('|');
}

// A resolved entry is valid until its date: if the case happens again after that, the fix did not hold and it comes
// back first, flagged as reopened.
export function applyResolved(proposals, resolved) {
  const done = new Map(resolved.map((r) => [r.case, r]));
  for (const p of proposals) {
    const r = done.get(p.case);
    if (!r) continue;
    if (String(p.last || '').slice(0, 10) > r.until) p.reopened = r; else p.resolved = r;
  }
}

const bySize = (a, b) => b.accounts - a.accounts || b.times - a.times || (a.last < b.last ? 1 : -1);
export const rank = (a, b) => Number(Boolean(b.reopened)) - Number(Boolean(a.reopened)) || Number(Boolean(a.resolved)) - Number(Boolean(b.resolved)) || bySize(a, b);

function finish(g, opts) {
  const { class: cls, rule } = classify(g, opts);
  const p = { ...g, accounts: g.accounts.size, class: cls, rule, needed: testNeeded(g) };
  p.case = caseKey(p);
  return p;
}

const asSlow = (g) => ({ tool: g.tool, times: g.times, accounts: g.accounts.size, maxMs: g.maxMs, first: g.first, last: g.last });

/** @param {any} [input] @param {any} [options] */
export function propose({ feedback = [], traces = [], alerts = [], resolved = [], summary = null } = {}, options = {}) {
  const opts = settings(options);
  const ctx = { opts, groups: new Map(), calls: 0, active: new Set(), clients: {} };
  scanTraces(ctx, traces);
  scanAlerts(ctx, alerts);
  const all = [...ctx.groups.values()];
  const proposals = [...all.filter((g) => g.origin), ...feedback.map(fromFeedback)].map((g) => finish(g, opts));
  applyResolved(proposals, resolved);
  proposals.sort(rank);
  proposals.forEach((p, i) => { p.n = i + 1; });
  const slow = all.filter((g) => !g.origin).map(asSlow).sort((a, b) => b.maxMs - a.maxMs);
  return { totals: { calls: ctx.calls, accounts: traces.length, active: ctx.active.size, feedback: feedback.length, clients: ctx.clients, summary }, proposals, slow, slowMs: opts.slowMs };
}
