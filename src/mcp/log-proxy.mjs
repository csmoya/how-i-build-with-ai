#!/usr/bin/env node
// A transparent stdio proxy in front of any MCP server that writes one JSON line per tool call (tool, arguments,
// whether it errored, the start of the result) to a log file. The scenario checks judge that log, so the server under
// test needs no logging code of its own.
//
//   node src/mcp/log-proxy.mjs <log.jsonl> <command> [args...]
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const RESULT_PREVIEW = 4000;

// Pairs each tools/call request with its response by JSON-RPC id. Pure, so it is tested without processes.
export function createCallRecorder(now = () => new Date().toISOString()) {
  const open = new Map();
  return {
    onRequest(msg) {
      if (msg?.method === 'tools/call' && msg.id !== undefined) open.set(msg.id, msg.params ?? {});
    },
    onResponse(msg) {
      if (!open.has(msg?.id)) return null;
      const params = open.get(msg.id);
      open.delete(msg.id);
      const result = msg.result ?? {};
      return { at: now(), tool: params.name, args: params.arguments ?? {}, isError: Boolean(result.isError || msg.error),
        result: (result.content ?? []).map((c) => c.text ?? '').join('\n').slice(0, RESULT_PREVIEW) };
    },
  };
}

const parse = (line) => { try { return JSON.parse(line); } catch { return null; } };

export function startProxy(logPath, command, args) {
  const recorder = createCallRecorder();
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'] });
  createInterface({ input: process.stdin }).on('line', (line) => {
    recorder.onRequest(parse(line));
    child.stdin.write(`${line}\n`);
  }).on('close', () => child.stdin.end());
  createInterface({ input: child.stdout }).on('line', (line) => {
    const entry = recorder.onResponse(parse(line));
    if (entry) appendFileSync(logPath, `${JSON.stringify(entry)}\n`);
    process.stdout.write(`${line}\n`);
  });
  child.on('exit', (code) => process.exit(code ?? 0));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [logPath, command, ...args] = process.argv.slice(2);
  startProxy(logPath, command, args);
}
