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

// A server of one era or the other, or of neither, in a few lines: what it answers to each method.
const P = 'io.modelcontextprotocol/';
const fake = (answer) => ({ command: process.execPath, args: ['-e', `
  const answer = ${answer};
  require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
    const m = JSON.parse(line);
    const r = m.id === undefined ? null : answer(m, m.params?._meta?.['${P}protocolVersion']);
    if (r) console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...r }));
  });`] });
const TOOL = `{ name: 'a', description: 'b', inputSchema: { type: 'object' } }`;
const refuse = `{ error: { code: -32022, message: 'Unsupported protocol version', data: { supported: ['2027-01-01'] } } }`;

test('a server that only speaks MCP 2026-07-28 is read without a handshake', async () => {
  const spec = fake(`(m, version) => version !== '2026-07-28' ? ${refuse}
    : m.method === 'server/discover' ? { result: { resultType: 'complete', supportedVersions: ['2026-07-28'], capabilities: { tools: {} }, _meta: { '${P}serverInfo': { name: 'new' } } } }
    : m.method === 'tools/list' ? { result: { resultType: 'complete', tools: [${TOOL}] } }
    : { result: { resultType: 'complete', content: [{ type: 'text', text: JSON.stringify(m.params.arguments) + typeof m.params._meta['${P}clientCapabilities'] }] } }`);
  await withServer(spec, async (c) => {
    assert.deepEqual([c.initialized.protocolVersion, c.initialized.serverInfo.name], ['2026-07-28', 'new']);
    assert.deepEqual((await c.listTools()).map((t) => t.name), ['a']);
    assert.equal(textOf(await c.callTool('a', { x: 1 })), '{"x":1}object');
  });
});

test('a server that only speaks the older MCP still gets its handshake, whether it refuses the probe or says nothing', async () => {
  for (const unknown of [`{ error: { code: -32601, message: 'no' } }`, `{ error: { code: -32602, message: 'before initialize' } }`, 'null']) {
    const spec = { ...fake(`(m, version) => version ? ${unknown} : m.method === 'initialize' ? { result: { protocolVersion: m.params.protocolVersion, serverInfo: { name: 'old' } } } : { result: { tools: [${TOOL}] } }`), probeMs: 1500 };
    await withServer(spec, async (c) => {
      assert.deepEqual([c.initialized.protocolVersion, c.initialized.serverInfo.name], ['2025-06-18', 'old'], unknown);
      assert.equal((await c.listTools()).length, 1);
    });
  }
});

test('a server of the new era that is slow to start is not taken for an old one', async () => {
  const spec = fake(`(m, version) => version !== '2026-07-28' ? { error: { code: -32601, message: 'no initialize' } } : { result: { supportedVersions: ['2026-07-28'], tools: [${TOOL}] } }`);
  spec.args[1] = `setTimeout(() => {${spec.args[1]}}, 600)`;
  await withServer({ ...spec, probeMs: 100 }, async (c) => {
    assert.equal(c.initialized.protocolVersion, '2026-07-28');
    assert.equal((await c.listTools()).length, 1);
  });
});

test('a modern server with no version in common says so, instead of being tried with a handshake it does not have', async () => {
  await assert.rejects(withServer(fake(`() => (${refuse})`), () => assert.fail('connected')), /-32022.*2027-01-01/);
  await assert.rejects(withServer(fake(`() => ({ result: { supportedVersions: ['2027-01-01'] } })`), () => assert.fail('connected')), /2027-01-01/);
});

test('Quill is read in its current version by the client every gate uses', async () => {
  await withServer(serverSpec(loadConfig({ cwd: ROOT })), async (c) => assert.equal(c.initialized.protocolVersion, '2026-07-28'));
});
