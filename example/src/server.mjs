#!/usr/bin/env node
// Quill over stdio. State lives in the JSON file named by QUILL_DB (in memory when unset). Every tool call reads the
// file, applies the call and saves it, as one transaction (store.mjs), so each `claude -p` turn of a scenario sees what
// the previous turn left, and two Quill processes open on the same file do not overwrite each other.
//   QUILL_DB=state.json node example/src/server.mjs
import { createInterface } from 'node:readline';
import { createQuill, emptyState } from './quill.mjs';
import { load, transaction } from './store.mjs';

const path = process.env.QUILL_DB;
const memory = emptyState();

function respond(msg) {
  if (!path) return createQuill(memory).handle(msg);
  if (msg.method !== 'tools/call') return createQuill(load(path)).handle(msg);
  return transaction(path, (state) => createQuill(state).handle(msg));
}

for await (const line of createInterface({ input: process.stdin })) {
  let msg;
  try { msg = JSON.parse(line); } catch { continue; }
  const response = respond(msg);
  if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
}
