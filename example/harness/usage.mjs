// EXAMPLE usage adapter for `ohc event-model --read-usage`. Quill has no users, so this returns invented, fixed usage
// with the shape src/event-model/usage.mjs expects. A real adapter reads your own telemetry (an admin endpoint, a
// database, an analytics export) and returns the same shape, with aliases instead of emails.
const at = (day, hour, minute = 0) => `2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`;
const call = (tool) => (t) => ({ at: t, kind: 'call', tool });
const connect = (t) => ({ at: t, kind: 'connect' });

// 30 accounts: 22 signed in, 15 saved something. a1–a15 use it; a16–a22 signed in and saved nothing; a23–a30 never did.
const accounts = Array.from({ length: 30 }, (_, k) => ({ id: `a${k + 1}`, entered: k < 22, saved: k < 15 }));

// The 15 that use it: most in the morning on weekdays, a few in the evening, two at the weekend (5 and 6 Dec).
const users = Array.from({ length: 15 }, (_, k) => {
  const hour = k < 9 ? 7 : k < 13 ? 19 : 12;
  const days = k < 5 ? [1, 2, 3, 8, 9, 10] : k < 13 ? [2, 9] : [5, 6];
  // Within the visit they already make, a few also add a task (a1–a4), one completes it (a1) and some call a tool the
  // event model does not know (export_notes: a2, a3, a5). Nobody deletes or opens a note. This does not move the readings.
  const extra = /** @type {Function[]} */ ([k < 4 && call('add_task'), k === 0 && call('complete_task'), [1, 2, 4].includes(k) && call('export_notes')].filter(Boolean));
  return { account: `a${k + 1}`, events: days.flatMap((d) => [connect(at(d, hour)), call('list_tasks')(at(d, hour, 1)), call('add_note')(at(d, hour, 3)),
    ...extra.map((c, i) => c(at(d, hour, 4 + i)))]) };
});

const stuckOnes = [
  { account: 'a16', events: [connect(at(4, 9)), call('get_overview')(at(4, 9, 1))] },
  { account: 'a17', events: [connect(at(4, 10)), call('get_overview')(at(4, 10, 1)), call('find_notes')(at(4, 10, 2))] },
  { account: 'a18', events: [connect(at(7, 11)), call('get_overview')(at(7, 11, 1))] },
  { account: 'a19', events: [connect(at(7, 15))] },
  { account: 'a20', events: [connect(at(8, 16))] },
  { account: 'a21', events: [] },
];

export async function readUsage() {
  return { windowDays: 14, outcome: { value: 11, of: 30 }, accounts, traces: [...users, ...stuckOnes] };
}
