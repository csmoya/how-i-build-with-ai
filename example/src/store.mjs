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

// One try: false when the lock was taken over while the call ran, and then nothing was written.
function attempt(path, lock, apply, options) {
  const token = acquire(lock, options);
  try {
    const state = load(path);
    const result = apply(state);
    if (!owns(lock, token)) return { written: false };
    save(path, state);
    return { written: true, result };
  } finally {
    if (owns(lock, token)) rmSync(lock, { force: true });
  }
}

// Runs `apply(state)` on the state as it is on disk now and saves what it leaves. Nothing else touches the file
// meanwhile. `apply` may run more than once, each time on a fresh read, so it must change nothing but the state.
export function transaction(path, apply, options) {
  for (;;) {
    const tried = attempt(path, `${path}.lock`, apply, options);
    if (tried.written) return tried.result;
  }
}
