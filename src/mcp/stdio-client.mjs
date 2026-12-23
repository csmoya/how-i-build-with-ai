// A small MCP client over stdio (newline-delimited JSON-RPC), enough to list tools and call one: what the discovery
// gate needs to read tools/list and what the scenario checks need to read the final state of a run.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

// MCP 2026-07-28 has no handshake: every request carries its version. Older servers need `initialize` first. The client
// asks which one it is talking to with `server/discover`, as the specification says to do over stdio.
const VERSION = '2026-07-28';
const HANDSHAKE_VERSION = '2025-06-18';
const META = 'io.modelcontextprotocol/';
// Header mismatch, missing capability, unsupported version: only a server of the new era answers with these.
const MODERN_ERRORS = [-32020, -32021, -32022];

function settle(pending, line) {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  const waiter = pending.get(msg.id);
  if (!waiter) return;
  pending.delete(msg.id);
  if (msg.error) waiter.reject(Object.assign(new Error(`${msg.error.code}: ${msg.error.message}`), { rpc: msg.error }));
  else waiter.resolve(msg.result);
}

function rejectAll(pending, reason) {
  for (const waiter of pending.values()) waiter.reject(reason);
  pending.clear();
}

export const textOf = (result) => (result?.content ?? []).map((c) => c.text ?? '').join('\n');

const noCommonVersion = (reason, supported = []) => new Error(`${reason} (this client speaks ${VERSION} and ${HANDSHAKE_VERSION}; the server says ${supported.join(', ') || 'nothing'})`);

// The server's answer to the probe, or null when it is of the handshake era: any error but the new era's own.
// shortcut: a server that exits on a request before `initialize` is not started again; do that if one turns up.
async function discover(request, meta) {
  try {
    const found = await request('server/discover', { _meta: meta });
    if (found.supportedVersions?.includes(VERSION)) return found;
    if (found.supportedVersions?.includes(HANDSHAKE_VERSION)) return null;
    throw noCommonVersion('No MCP version in common', found.supportedVersions);
  } catch (e) {
    if (!e.rpc) throw e;
    if (MODERN_ERRORS.includes(e.rpc.code)) throw noCommonVersion(e.message, e.rpc.data?.supported);
    return null;
  }
}

// Silence is an old server that ignores what it does not know, or a new one still starting. So after `probeMs` the
// handshake is tried, and if it is refused, the answer to the probe has come by then: they are answered in order.
async function open(request, meta, hello, probeMs) {
  const probe = discover(request, meta);
  let timer;
  const silence = new Promise((resolve) => { timer = setTimeout(resolve, probeMs, 'silence'); });
  const found = await Promise.race([probe, silence]).finally(() => clearTimeout(timer));
  if (found && found !== 'silence') return { found };
  probe.catch(() => {});
  try { return { hello: await request('initialize', hello) }; } catch (e) {
    const late = found === 'silence' && e.rpc ? await Promise.race([probe, new Promise((resolve) => { setTimeout(resolve, 50, null); })]) : null;
    if (!late) throw e;
    return { found: late };
  }
}

export async function connectStdio({ command, args = [], env = {}, cwd = process.cwd(), clientName = 'how-i-build-with-ai', probeMs = 5000 }) {
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map();
  let nextId = 0;
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  createInterface({ input: child.stdout }).on('line', (line) => settle(pending, line));
  child.on('exit', (code) => rejectAll(pending, new Error(`MCP server exited (${code}): ${stderr.slice(-300)}`)));
  child.on('error', (e) => rejectAll(pending, e));
  const send = (msg) => child.stdin.write(`${JSON.stringify(msg)}\n`);
  const request = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    send({ jsonrpc: '2.0', id, method, params });
  });
  const clientInfo = { name: clientName, version: '1' };
  const meta = { [`${META}protocolVersion`]: VERSION, [`${META}clientInfo`]: clientInfo, [`${META}clientCapabilities`]: {} };
  const { found, hello } = await open(request, meta, { protocolVersion: HANDSHAKE_VERSION, capabilities: {}, clientInfo }, probeMs)
    .catch((e) => { child.kill(); throw e; });
  const initialized = found ? { ...found, protocolVersion: VERSION, serverInfo: found._meta?.[`${META}serverInfo`] } : hello;
  if (!found) send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  const ask = found ? (method, params = {}) => request(method, { ...params, _meta: { ...params._meta, ...meta } }) : request;
  return {
    initialized,
    request: ask,
    listTools: async () => (await ask('tools/list')).tools,
    callTool: (name, args = {}) => ask('tools/call', { name, arguments: args }),
    close: () => new Promise((resolve) => { child.once('exit', resolve); child.stdin.end(); }),
  };
}

// Connect, run `fn(client)`, always close.
export async function withServer(spec, fn) {
  const client = await connectStdio(spec);
  try { return await fn(client); } finally { await client.close(); }
}
