// A small MCP client over stdio (newline-delimited JSON-RPC), enough to list tools and call one: what the discovery
// gate needs to read tools/list and what the scenario checks need to read the final state of a run.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const PROTOCOL_VERSION = '2025-06-18';

function settle(pending, line) {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  const waiter = pending.get(msg.id);
  if (!waiter) return;
  pending.delete(msg.id);
  if (msg.error) waiter.reject(new Error(`${msg.error.code}: ${msg.error.message}`));
  else waiter.resolve(msg.result);
}

function rejectAll(pending, reason) {
  for (const waiter of pending.values()) waiter.reject(reason);
  pending.clear();
}

export const textOf = (result) => (result?.content ?? []).map((c) => c.text ?? '').join('\n');

export async function connectStdio({ command, args = [], env = {}, cwd = process.cwd(), clientName = 'how-i-build-with-ai' }) {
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
  const initialized = await request('initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: clientName, version: '1' } });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  return {
    initialized,
    request,
    listTools: async () => (await request('tools/list')).tools,
    callTool: (name, args = {}) => request('tools/call', { name, arguments: args }),
    close: () => new Promise((resolve) => { child.once('exit', resolve); child.stdin.end(); }),
  };
}

// Connect, run `fn(client)`, always close.
export async function withServer(spec, fn) {
  const client = await connectStdio(spec);
  try { return await fn(client); } finally { await client.close(); }
}
