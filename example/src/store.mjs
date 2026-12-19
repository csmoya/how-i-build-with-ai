// Quill's state file, shared by every Quill process that names it. One call is one transaction: take the lock, read the
// file, apply the call, write the whole state to a temporary file, rename it over the real one, release the lock.
// Reading inside the lock is what keeps two processes from overwriting each other; the rename keeps a reader, or a
// process that dies halfway, from ever seeing half a file. A lock held too long is taken over, so a dead process does
// not block the others; a process that was only slow finds its lock gone, does not write, and runs the call again.
// The design is checked in example/design/save-protocol.mjs. One gap is left: between checking the lock and the rename.
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { emptyState } from './quill.mjs';

const WAIT_MS = 5;
const GIVE_UP_MS = 5000;
// A lock older than this belongs to a process that died holding it. A call takes well under a millisecond.
const STALE_MS = 2000;

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

let taken = 0;
const newToken = () => `${process.pid}-${++taken}`;

function tryLock(lock, token) {
  try { writeFileSync(lock, token, { flag: 'wx' }); return true; } catch (e) { if (e.code !== 'EEXIST') throw e; return false; }
}

function owns(lock, token) {
  try { return readFileSync(lock, 'utf8') === token; } catch { return false; }
}

function ageOf(lock) {
  try { return Date.now() - statSync(lock).mtimeMs; } catch { return 0; }
}

export function acquire(lock, { giveUpMs = GIVE_UP_MS, staleMs = STALE_MS } = {}) {
  const deadline = Date.now() + giveUpMs;
  const token = newToken();
  while (!tryLock(lock, token)) {
    if (ageOf(lock) > staleMs) { rmSync(lock, { force: true }); continue; }
    if (Date.now() > deadline) throw new Error(`Quill could not lock ${lock} in ${giveUpMs} ms`);
    pause(WAIT_MS);
  }
  return token;
}

export const load = (path) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : emptyState());

export function save(path, state) {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(state, null, 1));
  renameSync(temporary, path);
}

// One call as the four steps of the design, in the order one process takes them. `transaction` runs them in a row;
// example/test/model-based.test.js runs them for two processes in every order the design's model allows.
export function steps(path, apply, options) {
  const lock = `${path}.lock`;
  let token = null;
  let state = null;
  let result;
  return {
    lock() { token = acquire(lock, options); },
    read() { state = load(path); },
    // False when the lock was taken over while the call ran, and then nothing is written.
    write() {
      result = apply(state);
      if (!owns(lock, token)) return false;
      save(path, state);
      return true;
    },
    release() { if (owns(lock, token)) rmSync(lock, { force: true }); },
    result: () => result,
  };
}

function attempt(path, apply, options) {
  const call = steps(path, apply, options);
  call.lock();
  try {
    call.read();
    return { written: call.write(), result: call.result() };
  } finally {
    call.release();
  }
}

// Runs `apply(state)` on the state as it is on disk now and saves what it leaves. Nothing else touches the file
// meanwhile. `apply` may run more than once, each time on a fresh read, so it must change nothing but the state.
export function transaction(path, apply, options) {
  for (;;) {
    const tried = attempt(path, apply, options);
    if (tried.written) return tried.result;
  }
}
