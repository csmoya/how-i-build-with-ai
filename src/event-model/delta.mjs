// The delta review: the event model against what really happened. Two questions, asked from the traces the usage
// adapter returns (see usage.mjs):
//   1. which events does the model promise that nobody fires (the tools of their slice get no calls);
//   2. which real behaviour does the model not contemplate (tools called that no slice lists, call pairs no slice covers).
// It also compares with the previous run (events that stopped firing or started) and says which events rest on a single
// account. Pure and deterministic: no model calls. It never edits the model; it only suggests what a person could write.
// Accounts appear as aliases (c1, c2...) whatever the adapter calls them, so an email can never reach the report.

export const PAIR_WITHIN_MS = 10 * 60e3;
export const MIN_PAIR_ACCOUNTS = 2;
const DAY_MS = 86400e3;

const aliases = (traces) => new Map([...new Set(traces.map((t) => t.account))].sort().map((a, i) => [a, `c${i + 1}`]));
const sortedAliases = (set) => [...set].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));

// The calls of the window as { account (alias), tool, at }, in time order per account. since: a date to cut at, or null.
/** @param {any[]} traces @param {number | null} [since] */
export function callsOf(traces, since = null) {
  const alias = aliases(traces);
  return traces.flatMap((t) => (t.events || []).filter((e) => e.kind === 'call' && e.tool && (since === null || Date.parse(e.at) >= since))
    .map((e) => ({ account: alias.get(t.account), tool: e.tool, at: Date.parse(e.at) }))).sort((a, b) => a.at - b.at);
}

// tool → { calls, accounts: Set(alias) }
export function toolStats(calls) {
  const stats = new Map();
  for (const c of calls) {
    const s = stats.get(c.tool) || { calls: 0, accounts: new Set() };
    s.calls++;
    s.accounts.add(c.account);
    stats.set(c.tool, s);
  }
  return stats;
}

const modelled = (model) => new Set(model.slices.flatMap((s) => s.built?.tools || []));

function sliceUse(slice, stats) {
  const tools = slice.built.tools;
  const used = tools.filter((t) => stats.has(t));
  const accounts = new Set(used.flatMap((t) => [...stats.get(t).accounts]));
  return { id: slice.id, title: slice.title, tools, dead: tools.filter((t) => !stats.has(t)), used: used.length, accounts,
    calls: used.reduce((n, t) => n + stats.get(t).calls, 0), golden: (slice.specs || []).filter((x) => x.golden).length,
    risk: Boolean(slice.risk), events: (slice.events || []).map((e) => e.id) };
}

const stakes = (s) => (s.golden ? 2 : 0) + (s.risk ? 2 : 0);

// Slices with a tool nobody called. A slice with every tool dark does not fire its events at all; with some, it is partial.
export function neverFired(model, stats) {
  return model.slices.filter((s) => s.built?.tools?.length).map((s) => sliceUse(s, stats)).filter((s) => s.dead.length)
    .map((s) => ({ ...s, silent: s.used === 0, kind: s.golden && s.risk ? 'golden and risk' : s.golden ? 'golden' : s.risk ? 'risk' : 'other' }))
    .sort((a, b) => stakes(b) - stakes(a) || b.golden - a.golden || a.id.localeCompare(b.id));
}

// Events fired: one per event id, with the calls and the accounts of the tools of its slice.
export function firedEvents(model, stats) {
  const events = [];
  for (const s of model.slices.filter((x) => x.built?.tools?.length)) {
    const u = sliceUse(s, stats);
    for (const id of u.events) events.push({ id, slice: s.id, fired: u.used > 0, calls: u.calls, accounts: sortedAliases(u.accounts) });
  }
  return events;
}

export function unmodelled(model, stats) {
  const known = modelled(model);
  return [...stats].filter(([tool]) => !known.has(tool)).map(([tool, s]) => ({ tool, calls: s.calls, accounts: s.accounts.size }))
    .sort((a, b) => b.calls - a.calls || a.tool.localeCompare(b.tool));
}

// Pairs "A then B within ten minutes by the same account" that repeat across accounts and that no one slice lists whole.
export function pairs(model, calls, { within = PAIR_WITHIN_MS, minAccounts = MIN_PAIR_ACCOUNTS } = {}) {
  const byAccount = new Map();
  for (const c of calls) byAccount.set(c.account, [...(byAccount.get(c.account) || []), c]);
  const seen = new Map();
  for (const [account, list] of byAccount) {
    for (let i = 1; i < list.length; i++) {
      const [a, b] = [list[i - 1], list[i]];
      if (a.tool === b.tool || b.at - a.at > within) continue;
      const key = `${a.tool} → ${b.tool}`;
      const p = seen.get(key) || { pair: key, a: a.tool, b: b.tool, count: 0, accounts: new Set() };
      p.count++;
      p.accounts.add(account);
      seen.set(key, p);
    }
  }
  const covered = (p) => model.slices.some((s) => (s.built?.tools || []).includes(p.a) && s.built.tools.includes(p.b));
  return [...seen.values()].filter((p) => p.accounts.size >= minAccounts && !covered(p))
    .map((p) => ({ pair: p.pair, count: p.count, accounts: p.accounts.size })).sort((a, b) => b.accounts - a.accounts || b.count - a.count || a.pair.localeCompare(b.pair));
}

// The history keeps counts only, one line per day: { on, windowDays, events: { id: { calls, accounts } }, unmodelled: [tool] }.
export function historyEntry({ on, windowDays, fired, unmodelledTools }) {
  return { on, windowDays, events: Object.fromEntries(fired.filter((e) => e.fired).map((e) => [e.id, { calls: e.calls, accounts: e.accounts.length }])),
    unmodelled: unmodelledTools.map((u) => u.tool) };
}

export const parseHistory = (text) => text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
export const addHistory = (history, entry) => [...history.filter((h) => h.on !== entry.on), entry].sort((a, b) => a.on.localeCompare(b.on));
export const historyText = (history) => history.map((h) => JSON.stringify(h)).join('\n') + '\n';

// Against the last run before this one.
export function drift(history, entry) {
  const prev = history.filter((h) => h.on < entry.on).at(-1);
  if (!prev) return { since: null, stopped: [], started: [] };
  const before = Object.keys(prev.events), now = Object.keys(entry.events);
  return { since: prev.on, stopped: before.filter((id) => !now.includes(id)).sort(), started: now.filter((id) => !before.includes(id)).sort() };
}

export const singleAccount = (fired) => fired.filter((e) => e.fired && e.accounts.length === 1).map((e) => ({ id: e.id, slice: e.slice, calls: e.calls, account: e.accounts[0] }));

// The three things a person could write for a finding. Suggestions only.
const FINDINGS = {
  never: (s) => ({ about: `${s.id}: ${s.dead.join(', ')} never called`,
    opportunity: `Why does nobody reach "${s.title}"? Find the person's need behind it, or whether the idea should leave the tree.`,
    promise: `Say when "${s.title}" should happen in real use: a given/when/then for the first call.`,
    scenario: `A layer 5 scenario where the AI is asked for something only ${s.dead[0]} can answer, to see whether it ever chooses it.` }),
  unmodelled: (u) => ({ about: `${u.tool}: called ${u.calls} times by ${u.accounts} accounts, in no slice`,
    opportunity: `Which need does ${u.tool} serve? Add the opportunity, or the idea, that explains it.`,
    promise: `A slice that lists ${u.tool} under built, with what the person gets.`,
    scenario: `A layer 5 scenario that makes ${u.tool} the right choice, and a regression case from the real calls (ohc cases).` }),
  pair: (p) => ({ about: `${p.pair}: ${p.count} times across ${p.accounts} accounts, in no slice`,
    opportunity: `What is the person trying to do when they ask for both?`,
    promise: `A slice, or a promise, for that sequence as one outcome.`,
    scenario: `A layer 5 scenario that asks for the whole sequence.` }),
};

export function suggestions({ never, unmodelled: un, pairs: ps }) {
  return [...never.filter((s) => s.kind !== 'other' || s.silent).map(FINDINGS.never), ...un.map(FINDINGS.unmodelled), ...ps.slice(0, 3).map(FINDINGS.pair)];
}

// The whole review, from the model, the adapter's usage and the history. days: a window to cut at, or null for the adapter's own.
export function delta({ model, usage, history = [], on, days = null, requireFired = [] }) {
  const windowDays = days ?? usage.windowDays;
  const since = days === null ? null : Date.parse(`${on}T23:59:59Z`) - days * DAY_MS;
  const calls = callsOf(usage.traces || [], since);
  const stats = toolStats(calls);
  const fired = firedEvents(model, stats);
  const un = unmodelled(model, stats);
  const entry = historyEntry({ on, windowDays, fired, unmodelledTools: un });
  const never = neverFired(model, stats);
  const result = { on, windowDays, calls: calls.length, accounts: new Set(calls.map((c) => c.account)).size, never, fired, unmodelled: un,
    pairs: pairs(model, calls), drift: drift(history, entry), single: singleAccount(fired), entry };
  result.suggestions = suggestions(result);
  result.gate = gateFailures(result, model, requireFired);
  return result;
}

// What --gate refuses: tools no slice lists, and the slices that eventModel.delta.requireFired names while none of their tools fired.
export function gateFailures(result, model, requireFired) {
  const silent = new Set(result.never.filter((s) => s.silent).map((s) => s.id));
  return [...result.unmodelled.map((u) => `UNMODELLED ${u.tool} · called ${u.calls} times and no slice lists it · add it to a slice, or find out why it is called`),
    ...requireFired.filter((id) => silent.has(id) || !model.slices.some((s) => s.id === id))
      .map((id) => `NEVER FIRED ${id} · a slice that must fire got no calls in the window · find out why nobody triggers it`)];
}
