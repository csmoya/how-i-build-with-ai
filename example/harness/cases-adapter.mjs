// EXAMPLE adapter for `ohc cases`. Quill has no users, so this returns INVENTED telemetry with the shape
// src/commands/cases.mjs expects. A real adapter reads your own telemetry (an admin endpoint, a database, an analytics
// export) and returns the same shape. No content: events carry a tool name, a timestamp and, for errors, the message.
const t = (day, hh, mm, ss = 0) => `2026-12-${String(day).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}Z`;
const ok = (at, tool, extra = {}) => ({ at, tool, error: false, ms: 120, client: 'assistant-a', ...extra });
const fail = (at, tool, message, extra = {}) => ({ ...ok(at, tool, extra), error: true, ...(message ? { message } : {}) });
const brake = (at, name, tool) => ({ at, brake: name, tool, client: 'assistant-a' });

// Three accounts pass a due date in the wrong format, read the error and get it right on the next call.
const dueDate = ['acct-ant', 'acct-bee', 'acct-cat'].map((id, k) => ({ id, events: [
  ok(t(3 + k, 9, 0), 'list_tasks', { session: 's1' }),
  fail(t(3 + k, 9, 1), 'add_task', 'due must be an ISO date such as 2026-12-31', { session: 's1' }),
  ok(t(3 + k, 9, 2), 'add_task', { session: 's1' }),
] }));

const others = [
  // A tool that fails with no message after the trace started keeping them: a defect. One before that day: not known.
  { id: 'acct-dog', events: [
    fail(t(1, 8, 0), 'get_overview', ''), ok(t(1, 8, 1), 'list_tasks'),
    fail(t(9, 14, 0), 'get_overview', ''), ok(t(9, 14, 1), 'find_notes', { ms: 3400 }),
  ] },
  // A batch read: five note ids opened within the same second, one of them unknown. Not a model correcting itself.
  { id: 'acct-eel', events: [
    ...['n1', 'n2', 'n3', 'n4'].map(() => ok(t(5, 11, 0, 1), 'open_note', { session: 's2', client: 'assistant-b' })),
    fail(t(5, 11, 0, 1), 'open_note', 'no note with that id', { session: 's2', client: 'assistant-b' }),
    ok(t(5, 11, 0, 2), 'open_note', { session: 's2', client: 'assistant-b' }),
  ] },
  // The server stops the model twice from bulk writes it was told to ask about; another account once.
  { id: 'acct-fox', events: [
    ok(t(6, 16, 0), 'find_notes', { ms: 2600 }), brake(t(6, 16, 1), 'remove_without_asking', 'remove_note'),
    ok(t(6, 16, 5), 'find_notes'), brake(t(6, 16, 6), 'remove_without_asking', 'remove_note'),
  ] },
  { id: 'acct-gnu', events: [brake(t(7, 10, 0), 'remove_without_asking', 'remove_note'), brake(t(7, 10, 1), 'unknown_brake', 'add_note')] },
];

const feedback = [
  { id: '2026-12-04-0001', kind: 'missing-capability', tool: 'add_task', tried: 'Give a task a priority', happened: 'The tool has no priority field', repro: 'add_task with priority "high"', client: 'assistant-a', who: 'acct-ant', at: t(4, 9, 5) },
  { id: '2026-12-08-0002', kind: 'problem', tool: 'find_notes', tried: 'Search with two words in a different order', happened: 'Nothing came back', workaround: 'Searched one word at a time', client: 'assistant-b', who: 'acct-eel', at: t(8, 10, 0) },
];

// A 5xx alert on the transport twice, and a day with no route recorded.
const alerts = [{ route: '/mcp', count: 2, day: '2026-12-10' }, { count: 1, day: '2026-12-01' }];

export async function readCases() {
  const accounts = [...dueDate, ...others];
  const calls = accounts.flatMap((a) => a.events).filter((/** @type {any} */ e) => !e.brake).length;
  return { feedback, accounts, alerts, summary: { calls } };
}
