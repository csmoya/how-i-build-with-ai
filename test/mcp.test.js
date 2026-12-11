import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCallRecorder } from '../src/mcp/log-proxy.mjs';
import { withServer, textOf } from '../src/mcp/stdio-client.mjs';
import { proxiedSpec, readCallLog } from '../src/scenarios/runner.mjs';
import { serverSpec, stateEnv } from '../src/mcp/server-spec.mjs';
import { loadConfig } from '../src/config.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('the recorder pairs a tools/call with its response by id and ignores everything else', () => {
  const rec = createCallRecorder(() => 'T');
  rec.onRequest({ id: 1, method: 'tools/list' });
  rec.onRequest({ id: 2, method: 'tools/call', params: { name: 'add_note', arguments: { title: 'x' } } });
  assert.equal(rec.onResponse({ id: 1, result: {} }), null);
  assert.deepEqual(rec.onResponse({ id: 2, result: { content: [{ type: 'text', text: 'ok' }] } }),
    { at: 'T', tool: 'add_note', args: { title: 'x' }, isError: false, result: 'ok' });
  assert.equal(rec.onResponse({ id: 2, result: {} }), null);
  rec.onRequest({ id: 3, method: 'tools/call', params: { name: 'boom' } });
  assert.equal(rec.onResponse({ id: 3, error: { code: -1, message: 'x' } }).isError, true);
  assert.equal(rec.onResponse(null), null);
});

test('through the proxy, the real server answers and every tool call lands in the log', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohc-proxy-'));
  const log = join(dir, 'calls.jsonl');
  const config = loadConfig({ cwd: ROOT });
  const spec = proxiedSpec(serverSpec(config, stateEnv(config, join(dir, 'state.json'))), log);
  const text = await withServer(spec, async (c) => {
    assert.equal(c.initialized.serverInfo.name, 'quill');
    await c.callTool('add_note', { title: 'Kettle', body: 'Descale monthly.' });
    return textOf(await c.callTool('find_notes', { query: 'kettle' }));
  });
  assert.match(text, /n1 Kettle/);
  assert.deepEqual(readCallLog(log, 1).map((e) => [e.tool, e.turn]), [['add_note', 1], ['find_notes', 1]]);
  assert.equal(JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')).notes.length, 1);
});

test('a JSON-RPC error rejects the request; a missing log file reads as no calls', async () => {
  const config = loadConfig({ cwd: ROOT });
  await withServer(serverSpec(config), async (c) => {
    await assert.rejects(c.request('no/such/method'), /-32601/);
  });
  assert.deepEqual(readCallLog('/nonexistent/log.jsonl', 1), []);
});

test('serverSpec makes file arguments absolute and leaves the rest alone', () => {
  const config = { root: ROOT, server: { command: 'python3', args: ['example/src/server.mjs', '--flag'], env: { A: '1' } } };
  const spec = serverSpec(config, { B: '2' });
  assert.equal(spec.command, 'python3');
  assert.deepEqual(spec.args, [join(ROOT, 'example/src/server.mjs'), '--flag']);
  assert.deepEqual(spec.env, { A: '1', B: '2' });
  assert.deepEqual(stateEnv({ server: { stateEnv: null } }, '/x'), {});
});
