// From real usage to the opportunity solution tree. Your product's own adapter (eventModel.usage.module) reads usage
// from wherever it lives and returns counts and traces; this module turns them into one reading: the outcome metric on
// that date, and the answers to the opportunities that name a reader (`reads` on the opportunity).
//
// `ohc event-model --read-usage` adds the reading to the readings file (one per day; the latest wins). The board draws
// it, and the check uses it to say when the outcome has gone too long unread and what the outcome was when an idea's
// metric was due. Counts only: no emails, no content, no queries.
//
// What the adapter returns:
//   { windowDays, outcome: { value, of },
//     accounts: [{ id, entered, saved }],                       entered: signed in at least once; saved: has anything saved
//     traces: [{ account, events: [{ at, kind, tool }] }] }      kind: 'connect' (an assistant connected) or 'call' (a tool call)
// Use an alias for `id` and `account`, never an email: the reading goes into git.

// The readers: which question of the tree the traces can answer. An opportunity with `reads` names one of these.
export const READERS = {
  stuck: 'at which step the accounts that sign in and save nothing stop',
  moments: 'at what time of day and on which days the accounts that use it open it',
};

// A visit starts after 30 minutes without activity: the unit of "opened it".
export const PAUSE_MS = 30 * 60e3;
/** @type {[string, number][]} */
const BANDS = [['night', 0], ['morning', 6], ['midday', 12], ['afternoon', 15], ['evening', 20]];
const WEEKEND = ['Sat', 'Sun'];

const hourIn = (at, timeZone) => Number(new Date(at).toLocaleString('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }));
const weekday = (at, timeZone) => new Date(at).toLocaleString('en-GB', { timeZone, weekday: 'short' });
const localDay = (at, timeZone) => new Date(at).toLocaleDateString('sv-SE', { timeZone });
export const bandOf = (at, timeZone = 'UTC') => /** @type {any[]} */ (BANDS.filter(([, from]) => hourIn(at, timeZone) >= from).at(-1))[0];

// The step where an account that signed in and saved nothing stopped, read from its trace; `last` is its last tool.
function stepOf(events) {
  if (!events.length) return { step: 'no trace in the window' };
  const calls = events.filter((e) => e.kind === 'call');
  if (!calls.length) return { step: events.some((e) => e.kind === 'connect') ? 'connects an assistant and calls nothing' : 'signs in and never connects an assistant' };
  return { step: 'calls tools and still saves nothing', last: calls.at(-1).tool };
}

export function stuck(accounts, traces) {
  const byAccount = new Map(traces.map((t) => [t.account, t.events || []]));
  const empty = accounts.filter((a) => a.entered && !a.saved);
  const steps = new Map();
  for (const a of empty) {
    const { step, last } = stepOf(byAccount.get(a.id) || []);
    const g = steps.get(step) || { step, n: 0, last: [] };
    g.n++;
    if (last) g.last.push(last);
    steps.set(step, g);
  }
  return { accounts: accounts.length, neverEntered: accounts.filter((a) => !a.entered).length, enteredSavedNothing: empty.length,
    steps: [...steps.values()].sort((a, b) => b.n - a.n).map((g) => (g.last.length ? { ...g, last: g.last.sort() } : { step: g.step, n: g.n })) };
}

function visits(events) {
  const starts = [];
  let before = -Infinity;
  for (const e of [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const t = Date.parse(e.at);
    if (t - before > PAUSE_MS) starts.push(e.at);
    before = t;
  }
  return starts;
}

const median = (xs) => (xs.length ? (xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2) : 0);

// Each account counts once per time band and per kind of day, however much it uses the product, so one heavy account
// does not hide the rest. activeDays is the median of distinct days with use in the window: the habit.
export function moments(traces, timeZone = 'UTC') {
  const using = traces.map((t) => ({ starts: visits((t.events || []).filter((e) => e.kind === 'call')) })).filter((t) => t.starts.length);
  const bands = Object.fromEntries(BANDS.map(([b]) => [b, 0]));
  let weekdays = 0, weekends = 0;
  for (const t of using) {
    for (const b of new Set(t.starts.map((at) => bandOf(at, timeZone)))) bands[b]++;
    const days = t.starts.map((at) => weekday(at, timeZone));
    if (days.some((d) => !WEEKEND.includes(d))) weekdays++;
    if (days.some((d) => WEEKEND.includes(d))) weekends++;
  }
  const active = using.map((t) => new Set(t.starts.map((at) => localDay(at, timeZone))).size).sort((a, b) => a - b);
  return { accounts: using.length, visits: using.reduce((n, t) => n + t.starts.length, 0), bands, weekdays, weekends, activeDays: median(active), timeZone };
}

// One reading, from what the adapter returned.
export function reading({ on, source, usage, timeZone }) {
  return { on, windowDays: usage.windowDays, source, outcome: { value: usage.outcome.value, of: usage.outcome.of },
    stuck: stuck(usage.accounts || [], usage.traces || []), moments: moments(usage.traces || [], timeZone) };
}

// Adds a reading, one per day (today's replaces today's), sorted by date.
export const addReading = (readings, r) => [...readings.filter((x) => x.on !== r.on), r].sort((a, b) => a.on.localeCompare(b.on));
export const readingsJs = (readings) =>
  '// Written by `ohc event-model --read-usage` (src/event-model/usage.mjs): one reading of real usage per day. Counts only. Do not edit.\n/* global window */\n' +
  `window.READINGS = ${JSON.stringify(readings, null, 1)};\n`;

// The reading in force on a date: the last one not after it.
export const readingOn = (readings, date) => readings.filter((r) => r.on <= date).at(-1) || null;
export const outcomeValue = (r) => `${r.outcome.value} of ${r.outcome.of} (${Math.round((100 * r.outcome.value) / r.outcome.of)} %)`;

// What a reading answers to an opportunity's question, one line per fact.
export function answer(reads, r) {
  if (reads === 'stuck') {
    const s = r.stuck;
    return [`${s.enteredSavedNothing} sign in and save nothing; ${s.neverEntered} of ${s.accounts} never signed in`,
      ...s.steps.map((x) => `${x.n} · ${x.step}${x.last ? ` (last tool: ${x.last.join(', ')})` : ''}`)];
  }
  if (reads === 'moments') {
    const m = r.moments;
    const bands = Object.entries(m.bands).filter(([, n]) => n).sort((a, b) => b[1] - a[1]).map(([b, n]) => `${b} ${n}`);
    return [`${m.accounts} accounts opened it ${m.visits} times; median of ${m.activeDays} days with use in ${r.windowDays}`,
      `accounts per time band: ${bands.join(', ') || 'none'}`, `on weekdays ${m.weekdays}, at weekends ${m.weekends}`];
  }
  return [];
}
