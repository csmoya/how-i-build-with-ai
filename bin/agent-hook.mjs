#!/usr/bin/env node
// Optional agent hook entry point (see src/agent-hook.mjs and docs/agent-hook.md). Reads the hook JSON on stdin.
//   node bin/agent-hook.mjs [--agent codex]
// It never exits 1: to Claude Code that is a broken hook, which blocks nothing. Whatever goes wrong here exits 2.
import { readFileSync } from 'node:fs';

const agent = process.argv.includes('--agent') ? process.argv[process.argv.indexOf('--agent') + 1] : undefined;
try {
  const { runHook } = await import('../src/agent-hook.mjs');
  process.exitCode = await runHook({ stdin: readFileSync(0, 'utf8'), agent });
} catch (error) {
  process.stderr.write(`the agent hook could not start (${error.message}). Its checks did not run: tell the person.\n`);
  process.exitCode = 2;
}
