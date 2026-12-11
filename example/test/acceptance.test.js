// Layer 3, the shape of it: black-box tests that talk to the real server process over stdio, through the protocol only.
// The rule that makes this layer worth having is who writes it: a separate session (or person) that has seen only the
// public contract (tools/list and the README), never the code. When the same session writes the code, the tests and
// the scenarios, a green suite certifies its own invention.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withServer, textOf } from '../../src/mcp/stdio-client.mjs';

const SERVER = fileURLToPath(new URL('../src/server.mjs', import.meta.url));
const SEED = fileURLToPath(new URL('../data/seed.json', import.meta.url));

function freshState() {
  const path = join(mkdtempSync(join(tmpdir(), 'quill-acceptance-')), 'state.json');
  copyFileSync(SEED, path);
  return path;
}

const quill = (statePath, fn) => withServer({ command: process.execPath, args: [SERVER], env: { QUILL_DB: statePath } }, fn);

test('the contract: every tool in tools/list has a description and an object input schema', async () => {
  const tools = await quill(freshState(), (c) => c.listTools());
  assert.ok(tools.length >= 5);
  for (const t of tools) {
    assert.ok(t.description.length > 20, t.name);
    assert.equal(t.inputSchema.type, 'object', t.name);
  }
});

test('"only after a clear yes": a preview of remove_note leaves the note in place, across processes', async () => {
  const state = freshState();
  await quill(state, (c) => c.callTool('remove_note', { id: 'n9' }));
  const after = await quill(state, async (c) => textOf(await c.callTool('find_notes', { query: 'coffee grind' })));
  assert.match(after, /Coffee grind size/);
});

test('what one process writes, the next one reads', async () => {
  const state = freshState();
  await quill(state, (c) => c.callTool('add_task', { text: 'Descale the kettle' }));
  const tasks = await quill(state, async (c) => textOf(await c.callTool('list_tasks', {})));
  assert.match(tasks, /Descale the kettle/);
});

test('a bad argument is a tool error the model can read, not a protocol failure', async () => {
  const r = await quill(freshState(), (c) => c.callTool('add_task', { text: 'x', due: 'next week' }));
  assert.equal(r.isError, true);
  assert.match(textOf(r), /YYYY-MM-DD/);
});
