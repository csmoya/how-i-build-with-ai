// Optional agent hook: one fast gate the coding agent hears about right after it edits a file, instead of minutes later
// at push time. It reuses an existing gate and adds no check of its own; the pre-push hook and CI stay the guarantee.
//
// Opt-in and off by default: nothing runs until someone wires bin/agent-hook.mjs into a project's agent settings by hand
// (docs/agent-hook.md), and `agentHook.watch` in harness.config.json lists the files that trigger it. OHC_AGENT_HOOK=off
// turns it off without touching any file.
//
// The same script also answers two other moments (docs/agent-hook.md): PreToolUse, where an edit to a file in
// `agentHook.protect` is put in front of the person instead of going through, and Stop, where `agentHook.onStop` runs.
//
// Input: the JSON a PostToolUse hook gets on stdin. From Claude Code: { cwd, tool_name, tool_input: { file_path } }.
// From Codex, whose edits are patches: any string in tool_input that carries `*** Update File: <path>` lines (also Add
// and Delete), so several files can come in one edit.
// Output: exit 0 when the edit touches nothing watched, the gate passes, or it cannot measure (that never blocks an
// edit); exit 2 with the gate's findings on stderr when the gate fails, which is how the hook hands text back to the
// model. Checked against a live Claude Code session on 2026-12-14 (docs/agent-hook.md); the Codex wiring is not.
import { isAbsolute, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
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

function listed(file, entries, config) {
  if (!file) return false;
  const rel = relative(config.root, file);
  return !rel.startsWith('..') && entries.some((w) => matcher(w)(rel));
}

export const watched = (file, config) => listed(file, config.agentHook.watch, config);
// A protected file is a check the agent must not change on its own: a test a person agreed on, a pinned baseline.
export const protectedFile = (file, config) => listed(file, config.agentHook.protect ?? [], config);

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

const QUIET = { code: EXIT.ok, message: '' };
const tail = (r) => r.output.trimEnd().split('\n').slice(-40);

// PreToolUse: an edit to a protected check is not refused, it is put in front of the person (`ask`). The agent can still
// say the test is wrong; it cannot settle that by itself. No check runs here: the edit has not happened yet.
export function beforeEdit(input, config) {
  const file = editedPaths(input).find((f) => protectedFile(f, config));
  if (!file) return QUIET;
  return { ...QUIET, ask: `${relative(config.root, file)} is a protected check (agentHook.protect in harness.config.json). `
    + 'If it disagrees with the code, say which of the two you think is wrong and why; a person decides whether the check changes.' };
}

const git = (root, ...args) => {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout : null;
};
const lines = (text) => (text ?? '').split('\n').filter(Boolean);
const hashOf = (file) => (existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : 'deleted');

// What the hook remembers between calls: the content of each protected check it has already let through or reported.
// It lives inside .git, so it is never committed and never shows in the working tree. No repository, no memory.
function memory(root) {
  const dir = git(root, 'rev-parse', '--absolute-git-dir')?.trim();
  if (!dir) return null;
  const file = join(dir, 'ohc-agent-hook.json');
  let seen = {};
  try { seen = JSON.parse(readFileSync(file, 'utf8')); } catch { /* first use */ }
  return { seen, keep: () => writeFileSync(file, JSON.stringify(seen)) };
}

// An edit that reached PostToolUse went through PreToolUse first, so a person said yes to it: remember the result.
function approve(input, config) {
  const files = editedPaths(input).filter((f) => protectedFile(f, config));
  const m = files.length ? memory(config.root) : null;
  if (!m) return;
  for (const f of files) m.seen[relative(config.root, f)] = hashOf(f);
  m.keep();
}

// Protected checks that differ from the last commit and that nobody approved: changed through the shell, or by hand.
// Each one is said once; it is remembered as seen so the next turn does not repeat it.
export function changedBehind(config) {
  const m = memory(config.root);
  if (!m) return [];
  const names = [...lines(git(config.root, 'diff', '--name-only', '--relative', 'HEAD')), ...lines(git(config.root, 'ls-files', '--others', '--exclude-standard'))];
  const found = names.filter((rel) => protectedFile(join(config.root, rel), config) && m.seen[rel] !== hashOf(join(config.root, rel)));
  for (const rel of found) m.seen[rel] = hashOf(join(config.root, rel));
  if (found.length) m.keep();
  return found;
}

const behindText = (rel) => `${rel} is a protected check and it changed without a person's yes (not through an edit tool). `
  + `If you changed it, put it back with \`git checkout -- ${rel}\` and say what you wanted to change and why. If the person changed it, say so and carry on.`;

// Stop: protected checks changed behind the edit tools are reported, and the commands in agentHook.onStop run; either
// hands text back and the agent goes on. `stop_hook_active` marks the turn this hook already continued, so it never loops.
export function atStop(input, config, { run = runCommand } = {}) {
  if (input.stop_hook_active) return QUIET;
  const failed = (config.agentHook.onStop ?? []).map((cmd) => run(cmd, config.root)).filter((r) => !r.ok);
  const said = [...changedBehind(config).map(behindText), ...failed.flatMap((r) => [`\`${r.command}\` fails at the end of the turn:`, ...tail(r)])];
  return said.length ? { code: HOOK_BLOCK, message: said.join('\n') } : QUIET;
}

// PostToolUse: runs the configured gates and the project's own commands when a watched file was edited. Returns the
// hook's exit code and what to print on stderr.
export async function afterEdit(input, config, { run = runCommand } = {}) {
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
    said.push(`\`${r.command}\` failed after the edit to ${file}:`, ...tail(r));
  }
  return { code: failed ? HOOK_BLOCK : EXIT.ok, message: said.join('\n') };
}

const BY_EVENT = { PreToolUse: beforeEdit, Stop: atStop };
const afterApproved = (input, config, deps) => { approve(input, config); return afterEdit(input, config, deps); };

// One script for the three moments: before an edit, after it, and when the turn ends. An input without an event name
// is treated as "after an edit", which is what the hook did before it knew the other two.
export const decide = (input, config, deps = {}) => (BY_EVENT[input.hook_event_name] ?? afterApproved)(input, config, deps);

const write = (stream) => (m) => stream.write(`${m}\n`);

/** @param {{ stdin?: string, env?: Record<string, string | undefined>, err?: (m: string) => void, out?: (m: string) => void, config?: any }} [options] */
export async function runHook({ stdin, env = process.env, err = write(process.stderr), out = write(process.stdout), config } = {}) {
  if (disabled(env)) return EXIT.ok;
  const input = parseInput(stdin);
  const { code, message, ask } = await decide(input, config ?? loadConfig({ cwd: input.cwd ?? process.cwd() }));
  if (ask) out(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: ask } }));
  if (message) err(message);
  return code;
}
