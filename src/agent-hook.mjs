// Optional agent hook: one fast gate the coding agent hears about right after it edits a file, instead of minutes later
// at push time. It reuses an existing gate and adds no check of its own; the pre-push hook and CI stay the guarantee.
//
// Opt-in and off by default: nothing runs until someone wires bin/agent-hook.mjs into a project's agent settings by hand
// (docs/agent-hook.md), and `agentHook.watch` in harness.config.json lists the files that trigger it. OHC_AGENT_HOOK=off
// turns it off without touching any file.
//
// Input: the JSON a PostToolUse hook gets on stdin. From Claude Code: { cwd, tool_name, tool_input: { file_path } }.
// From Codex, whose edits are patches: any string in tool_input that carries `*** Update File: <path>` lines (also Add
// and Delete), so several files can come in one edit.
// Output: exit 0 when the edit touches nothing watched, the gate passes, or it cannot measure (that never blocks an
// edit); exit 2 with the gate's findings on stderr when the gate fails, which is how the hook hands text back to the
// model. Checked against a live Claude Code session on 2026-12-14 (docs/agent-hook.md); the Codex wiring is not.
import { isAbsolute, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { EXIT } from './args.mjs';
import { loadConfig } from './config.mjs';
import { COMMANDS } from './cli.mjs';

// Gates that run in well under a second on the example and need no network, model or key.
export const FAST_GATES = ['english', 'discovery', 'complexity', 'retrieval', 'event-model', 'permissions', 'stryker-ranges'];
export const HOOK_BLOCK = 2;
const OFF = new Set(['off', '0', 'false', 'no']);

export const disabled = (env) => OFF.has(String(env.OHC_AGENT_HOOK ?? '').toLowerCase());

export function parseInput(text) {
  try { return JSON.parse(text || '{}'); } catch { return {}; }
}

const PATCH_FILE = /^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm;

// Every file the edit touched, absolute: Claude Code's file_path or path, or the file headers of a Codex patch.
export function editedPaths(input) {
  const ti = input.tool_input;
  const direct = ti?.file_path ?? ti?.path ?? null;
  const strings = typeof ti === 'string' ? [ti] : Object.values(ti ?? {}).filter((v) => typeof v === 'string');
  const files = direct ? [direct] : strings.flatMap((s) => [...s.matchAll(PATCH_FILE)].map((m) => m[1].trim()));
  return [...new Set(files.map((f) => (isAbsolute(f) ? f : resolve(input.cwd ?? process.cwd(), f))))];
}

export const editedPath = (input) => editedPaths(input)[0] ?? null;

// A watch entry is a file (`src/tools.mjs`), a folder ending in / (`src/mcp/`) or a glob with * and ** (`src/**/*.js`),
// all relative to harness.config.json.
export function matcher(entry) {
  if (entry.endsWith('/')) return (rel) => rel.startsWith(entry);
  if (!entry.includes('*')) return (rel) => rel === entry;
  const re = new RegExp(`^${entry.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '\u0000').replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*').replace(/\u0000/g, '(?:.*/)?')}$`);
  return (rel) => re.test(rel);
}

export const watched = (file, config) => {
  if (!file) return false;
  const rel = relative(config.root, file);
  return !rel.startsWith('..') && config.agentHook.watch.some((w) => matcher(w)(rel));
};

// Runs one of the project's own fast checks (agentHook.commands) from the config's folder.
export function runCommand(command, root) {
  const r = spawnSync(command, { cwd: root, shell: true, encoding: 'utf8' });
  return { command, ok: r.status === 0, output: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

function collector() {
  const lines = [];
  return { lines, out: { log: (m) => lines.push(String(m)), error: (m) => lines.push(String(m)) } };
}

// `gate` is one fast gate, a list of them, or null.
export const gatesOf = ({ gate }) => [gate ?? []].flat();

// Runs the configured gates and the project's own commands when a watched file was edited. Returns the hook's exit code
// and what to print on stderr.
export async function decide(input, config, { run = runCommand } = {}) {
  const file = editedPaths(input).find((f) => watched(f, config));
  if (!file) return { code: EXIT.ok, message: '' };
  const { commands = [] } = config.agentHook;
  const said = [];
  let failed = false;
  for (const gate of gatesOf(config.agentHook)) {
    if (!FAST_GATES.includes(gate)) { said.push(`ohc agent hook: "${gate}" is not a fast gate; nothing was run.`); continue; }
    const c = collector();
    const result = await (await COMMANDS[gate].load()).run([], { config, out: c.out });
    if (result === EXIT.failed) { failed = true; said.push(`ohc ${gate} failed after the edit to ${file}:`, ...c.lines); }
    if (result === EXIT.notMeasured) said.push(`ohc agent hook: ${gate} could not measure; not blocking.`);
  }
  for (const r of commands.map((cmd) => run(cmd, config.root)).filter((x) => !x.ok)) {
    failed = true;
    said.push(`\`${r.command}\` failed after the edit to ${file}:`, ...r.output.trimEnd().split('\n').slice(-40));
  }
  return { code: failed ? HOOK_BLOCK : EXIT.ok, message: said.join('\n') };
}

export async function runHook({ stdin, env = process.env, err = (m) => process.stderr.write(`${m}\n`), config } = {}) {
  if (disabled(env)) return EXIT.ok;
  const input = parseInput(stdin);
  const { code, message } = await decide(input, config ?? loadConfig({ cwd: input.cwd ?? process.cwd() }));
  if (message) err(message);
  return code;
}
