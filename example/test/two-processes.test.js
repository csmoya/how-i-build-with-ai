// Two Quill processes on the same state file at the same time, which is what two assistant windows are. Each test here
// is an order of events that example tests on one process never produce. The orders themselves were found by the model
// in example/design/save-protocol.mjs; these tests hold the real server to what the model says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withServer, textOf } from '../../src/mcp/stdio-client.mjs';

const SERVER = fileURLToPath(new URL('../src/server.mjs', import.meta.url));
const SEED = fileURLToPath(new URL('../data/seed.json', import.meta.url));

function freshState() {
  const path = join(mkdtempSync(join(tmpdir(), 'quill-two-')), 'state.json');
  copyFileSync(SEED, path);
  return path;
}

const quill = (statePath, fn) => withServer({ command: process.execPath, args: [SERVER], env: { QUILL_DB: statePath } }, fn);
const idOf = (result) => result.structuredContent.id;

test('two processes open at once: a note saved by each is there afterwards, under different ids', async () => {
  const state = freshState();
  const ids = await quill(state, (a) => quill(state, async (b) => {
    await a.listTools();
    await b.listTools();
    const first = idOf(await a.callTool('add_note', { title: 'Zebra crossing rules', body: 'from the first window' }));
    const second = idOf(await b.callTool('add_note', { title: 'Walrus feeding times', body: 'from the second window' }));
    return [first, second];
  }));
  assert.notEqual(ids[0], ids[1], 'two notes, two ids');
  const found = (query) => quill(state, async (c) => textOf(await c.callTool('find_notes', { query })));
  assert.match(await found('zebra crossing'), /Zebra crossing rules/, 'the first window lost its note');
  assert.match(await found('walrus feeding'), /Walrus feeding times/);
});

test('a process that was open before another one wrote reads what the other one wrote', async () => {
  const state = freshState();
  const seen = await quill(state, (a) => quill(state, async (b) => {
    await a.listTools();
    await b.callTool('add_task', { text: 'Descale the kettle' });
    return textOf(await a.callTool('list_tasks', {}));
  }));
  assert.match(seen, /Descale the kettle/);
});

test('twenty calls from each of two processes at once: forty notes, forty ids, a file that still parses, no lock left', async () => {
  const state = freshState();
  const before = JSON.parse(readFileSync(state, 'utf8')).notes.length;
  await quill(state, (a) => quill(state, (b) => Promise.all(Array.from({ length: 20 }, (_, i) => [
    a.callTool('add_note', { title: `Alpha ${i}`, body: 'a' }), b.callTool('add_note', { title: `Beta ${i}`, body: 'b' })]).flat())));
  const { notes } = JSON.parse(readFileSync(state, 'utf8'));
  assert.equal(notes.length, before + 40);
  assert.equal(new Set(notes.map((n) => n.id)).size, notes.length, 'no id used twice');
  assert.deepEqual(readdirSync(dirname(state)), ['state.json'], 'no lock or temporary file left behind');
});
