#!/usr/bin/env node
// A model of how Quill processes share one state file, small enough to try every order of steps. It is the design, not
// the code: a few processes, a few calls each, one step at a time, in every interleaving. The rule it checks: when all
// the calls have returned, everything they saved is in the file. A design that breaks the rule comes back with the
// shortest order of steps that breaks it. This does what a TLA+ model checker does for a model this size, in plain
// JavaScript; it knows nothing about whether example/src/store.mjs implements the design (two-processes.test.js does).
//   node example/design/save-protocol.mjs
import { pathToFileURL } from 'node:url';

const step = (name, run, guard = () => true) => ({ name, run, guard });
const read = step('reads the file', (s, p) => { p.memory = [...s.file]; });
const unlock = step('releases the lock', (s) => { s.lock = null; });

// Each design is the list of steps one process takes for one call that saves `item`.
export const DESIGNS = {
  // What Quill did until 19 December 2026: read once when the process starts, then write its whole memory after each call.
  'read once at start, write everything after each call': {
    start: [read],
    call: (item) => [step(`writes its memory plus ${item}`, (s, p) => { p.memory.push(item); s.file = [...p.memory]; })],
  },
  'read before each call, no lock': {
    call: (item) => [read, step(`writes what it read plus ${item}`, (s, p) => { s.file = [...p.memory, item]; })],
  },
  // The core of example/src/store.mjs, when no process stalls.
  'lock, read, write, unlock': {
    call: (item) => [
      step('takes the lock', (s, p) => { s.lock = p.name; }, (s) => s.lock === null),
      read,
      step(`writes what it read plus ${item}`, (s, p) => { s.file = [...p.memory, item]; }),
      unlock,
    ],
  },
  // What store.mjs would do with a stale-lock takeover and nothing else: a process that stalls inside a call for longer
  // than the stale time has its lock taken, and writes anyway.
  'lock, read, write, unlock, and a lock held too long is taken over': {
    call: (item) => [
      step('takes the lock', (s, p) => { if (s.lock !== null) s.takeovers += 1; s.lock = p.name; }, (s) => s.lock === null || s.takeovers === 0),
      read,
      step(`writes what it read plus ${item}`, (s, p) => { s.file = [...p.memory, item]; }),
      unlock,
    ],
  },
  // What store.mjs does. The write checks that the lock is still its own and starts the call again when it is not. In
  // the model that check and the write are one step; in the code they are two, a few microseconds apart.
  'the same, and a write is refused when the lock is no longer its own': {
    call: (item) => [
      step('takes the lock', (s, p) => { if (s.lock !== null) s.takeovers += 1; s.lock = p.name; }, (s) => s.lock === null || s.takeovers === 0),
      read,
      step(`writes what it read plus ${item}, if the lock is still its own`, (s, p) => {
        if (s.lock === p.name) s.file = [...p.memory, item]; else p.at -= 3;
      }),
      step('releases the lock, if it is its own', (s, p) => { if (s.lock === p.name) s.lock = null; }),
    ],
  },
  // What store.mjs does, to the letter: the check and the write as the two steps they are in the code. The gap between
  // them is real and the model finds it. It needs a process to stall for longer than the stale time exactly there.
  'the same, with the check and the write as the two steps they are in the code': {
    call: (item) => [
      step('takes the lock', (s, p) => { if (s.lock !== null) s.takeovers += 1; s.lock = p.name; }, (s) => s.lock === null || s.takeovers === 0),
      read,
      step('checks that the lock is still its own', (s, p) => { if (s.lock !== p.name) p.at -= 3; }),
      step(`writes what it read plus ${item}`, (s, p) => { s.file = [...p.memory, item]; }),
      step('releases the lock, if it is its own', (s, p) => { if (s.lock === p.name) s.lock = null; }),
    ],
  },
};

// The design example/src/store.mjs implements, with the check and the write as one step.
export const IMPLEMENTED = 'the same, and a write is refused when the lock is no longer its own';

function programs(design, processes, calls) {
  return Array.from({ length: processes }, (_, i) => {
    const name = String.fromCharCode(65 + i);
    const items = Array.from({ length: calls }, (_, k) => `${name}${k + 1}`);
    return { name, items, steps: [...(design.start ?? []), ...items.flatMap((item) => design.call(item))] };
  });
}

const keyOf = (s) => JSON.stringify([s.file, s.lock, s.takeovers, s.procs.map((p) => [p.at, p.memory])]);

function broken(state, progs) {
  const finished = state.procs.every((p, i) => p.at === progs[i].steps.length);
  if (finished) {
    const missing = progs.flatMap((p) => p.items).filter((item) => !state.file.includes(item));
    return missing.length ? `every call returned and the file does not have ${missing.join(', ')}` : null;
  }
  const canMove = state.procs.some((p, i) => p.at < progs[i].steps.length && progs[i].steps[p.at].guard(state, p));
  return canMove ? null : 'no process can take a step and not every call has returned';
}

function successors(state, progs) {
  const next = [];
  state.procs.forEach((p, i) => {
    const s = progs[i].steps[p.at];
    if (!s || !s.guard(state, p)) return;
    const copy = structuredClone(state);
    const mover = copy.procs[i];
    mover.at += 1;
    s.run(copy, mover);
    next.push({ state: copy, said: `${mover.name} ${s.name}` });
  });
  return next;
}

// Breadth first over every reachable state, so the first broken state found has the shortest trace.
export function check(design, { processes = 2, calls = 1 } = {}) {
  const progs = programs(design, processes, calls);
  /** @type {any} */
  const first = { file: [], lock: null, takeovers: 0, procs: progs.map((p) => ({ name: p.name, at: 0, memory: [] })) };
  const seen = new Set([keyOf(first)]);
  /** @type {{ state: any, trace: string[] }[]} */
  let frontier = [{ state: first, trace: [] }];
  while (frontier.length) {
    const following = [];
    for (const { state, trace } of frontier) {
      const problem = broken(state, progs);
      if (problem) return { holds: false, states: seen.size, problem, trace };
      for (const { state: after, said } of successors(state, progs)) {
        const key = keyOf(after);
        if (seen.has(key)) continue;
        seen.add(key);
        following.push({ state: after, trace: [...trace, said] });
      }
    }
    frontier = following;
  }
  return { holds: true, states: seen.size, problem: null, trace: [] };
}

// Every complete order of steps the design allows, one by one: who moved at each step and what the file holds at the end.
// `check` visits each state once; this walks each path, which is what a test needs to replay them against the code.
export function* schedules(design, { processes = 2, calls = 1 } = {}) {
  const progs = programs(design, processes, calls);
  /** @type {any} */
  const first = { file: [], lock: null, takeovers: 0, procs: progs.map((p) => ({ name: p.name, at: 0, memory: [] })) };
  /** @type {{ state: any, order: string[] }[]} */
  const stack = [{ state: first, order: [] }];
  while (stack.length) {
    const { state, order } = /** @type {{ state: any, order: string[] }} */ (stack.pop());
    const next = successors(state, progs);
    if (!next.length) { yield { order, file: state.file, items: progs.flatMap((p) => p.items) }; continue; }
    for (const { state: after, said } of next) stack.push({ state: after, order: [...order, said[0]] });
  }
}

export function report(sizes = { processes: 2, calls: 2 }, out = console.log) {
  for (const [name, design] of Object.entries(DESIGNS)) {
    const r = check(design, sizes);
    out(`${r.holds ? 'holds ' : 'BREAKS'}  ${name} · ${r.states} states`);
    if (!r.holds) out([...r.trace.map((t, i) => `          ${i + 1}. ${t}`), `          -> ${r.problem}`].join('\n'));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) report();
