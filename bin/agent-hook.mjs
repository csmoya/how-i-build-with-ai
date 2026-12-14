#!/usr/bin/env node
// Optional agent hook entry point (see src/agent-hook.mjs and docs/agent-hook.md). Reads the hook JSON on stdin.
import { readFileSync } from 'node:fs';
import { runHook } from '../src/agent-hook.mjs';

process.exitCode = await runHook({ stdin: readFileSync(0, 'utf8') });
