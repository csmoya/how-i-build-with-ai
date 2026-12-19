// Quill's state file under the conditions two-processes.test.js cannot produce on demand: a lock left by a dead
// process, a lock that never frees, and a lock taken over in the middle of a call.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load, save, transaction } from '../src/store.mjs';

const fresh = () => join(mkdtempSync(join(tmpdir(), 'quill-store-')), 'state.json');
const jot = (title) => (state) => { state.notes.push({ id: `n${state.nextNote++}`, title }); return title; };

test('a transaction saves what the call left and leaves no lock or temporary file', () => {
  const path = fresh();
  assert.equal(transaction(path, jot('first')), 'first');
  assert.equal(transaction(path, jot('second')), 'second');
  assert.deepEqual(load(path).notes.map((n) => [n.id, n.title]), [['n1', 'first'], ['n2', 'second']]);
  assert.deepEqual(readdirSync(join(path, '..')), ['state.json']);
});

test('a call that throws releases the lock and changes nothing', () => {
  const path = fresh();
  transaction(path, jot('kept'));
  assert.throws(() => transaction(path, (state) => { state.notes.length = 0; throw new Error('boom'); }), /boom/);
  assert.deepEqual(load(path).notes.map((n) => n.title), ['kept']);
  assert.equal(transaction(path, jot('after')), 'after');
});

test('a lock left by a process that died is taken over; a lock that is fresh and never frees is an error, not a wait forever', () => {
  const path = fresh();
  writeFileSync(`${path}.lock`, 'dead-process');
  const longAgo = new Date(Date.now() - 60000);
  utimesSync(`${path}.lock`, longAgo, longAgo);
  assert.equal(transaction(path, jot('after the crash')), 'after the crash');
  writeFileSync(`${path}.lock`, 'busy-process');
  assert.throws(() => transaction(path, jot('never'), { giveUpMs: 30 }), /could not lock .*state\.json\.lock in 30 ms/);
  assert.deepEqual(load(path).notes.map((n) => n.title), ['after the crash']);
});

test('a lock taken over in the middle of a call: the write is refused, the call runs again on what the other one saved', () => {
  const path = fresh();
  let runs = 0;
  const result = transaction(path, (state) => {
    runs += 1;
    if (runs === 1) {
      // Another process decides this one is dead, takes the lock, saves its own note and leaves.
      writeFileSync(`${path}.lock`, 'the-other-process');
      const theirs = load(path);
      jot('theirs')(theirs);
      save(path, theirs);
      rmSync(`${path}.lock`);
    }
    return jot('mine')(state);
  });
  assert.equal(result, 'mine');
  assert.equal(runs, 2);
  assert.deepEqual(load(path).notes.map((n) => [n.id, n.title]), [['n1', 'theirs'], ['n2', 'mine']]);
  assert.deepEqual(readdirSync(join(path, '..')), ['state.json']);
});
