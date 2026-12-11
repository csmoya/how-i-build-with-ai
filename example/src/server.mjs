#!/usr/bin/env node
// Quill over stdio. State lives in the JSON file named by QUILL_DB (in memory when unset), saved after every call, so
// each `claude -p` turn of a scenario sees what the previous turn left.
//   QUILL_DB=state.json node example/src/server.mjs
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createQuill, emptyState } from './quill.mjs';

const path = process.env.QUILL_DB;
const quill = createQuill(path && existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : emptyState());

for await (const line of createInterface({ input: process.stdin })) {
  let msg;
  try { msg = JSON.parse(line); } catch { continue; }
  const response = quill.handle(msg);
  if (path && msg.method === 'tools/call') writeFileSync(path, JSON.stringify(quill.state, null, 1));
  if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
}
