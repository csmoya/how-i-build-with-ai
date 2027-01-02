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
// model. Checked against a live Claude Code session on 2026-12-14 and live with Codex on 2026-12-19 (docs/agent-hook.md).
import { isAbsolute, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { stripVTControlCharacters } from 'node:util';
import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { EXIT } from './args.mjs';
import { loadConfig } from './config.mjs';
import { COMMANDS } from './cli.mjs';
import { inspect, settings } from './branches.mjs';
import { closureAtStart, closureAtStop, oneLine } from './loose-ends.mjs';
import { productModelAtStart, productModelAtStop } from './product-model.mjs';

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
const STACK_LINE = /^\s+at .+:\d+:\d+\)?(?: \{)?$/;
const FAILING = /^✖ failing tests:/;

// What a failing command hands back: from the runner's list of failing tests on when there is one, otherwise the end of
// the output; never the stack lines, which push the message that matters out of the forty lines.
export function digest(output) {
  const all = output.trimEnd().split('\n');
  const from = all.findLastIndex((l) => FAILING.test(l));
  const kept = (from < 0 ? all : all.slice(from)).filter((l) => !STACK_LINE.test(l));
  return from < 0 ? kept.slice(-40) : kept.slice(0, 40);
}
const tail = (r) => digest(r.output);

// Tests that node:test left out of a suite that still passes. Its summary counts tests (`ℹ skipped 1`, `# todo 1`) and
// not suites, so the lines that mark each one are counted too: `﹣ name` and `ok 2 - name # SKIP`.
// shortcut: only the spec and tap reporters are read; another one, or another runner, can print a line that starts with NOT RUN.
const COUNTED = /^(?:ℹ|#) (?:skipped|todo) (\d+)$/gm;
const MARKED = /^\s*(?:﹣ |(?:not )?ok .* # (?:SKIP|TODO)\b)/gm;
export function skippedTests(output) {
  const plain = stripVTControlCharacters(output);
  const counted = [...plain.matchAll(COUNTED)].reduce((sum, m) => sum + Number(m[1]), 0);
  const n = Math.max(counted, [...plain.matchAll(MARKED)].length);
  return n ? `${n === 1 ? '1 test or suite' : `${n} tests or suites`} skipped or left as todo` : '';
}

// A shell command as one string: Claude Code sends `command` as text, Codex as a list of arguments.
export function shellCommand(input) {
  const c = input.tool_input?.command ?? input.tool_input?.cmd;
  return Array.isArray(c) ? c.join(' ') : typeof c === 'string' ? c : '';
}

// Ways a command line changes a file. Reading the text is all this does: a program that writes without any of these
// words, or a path built at run time, is not seen here. That case is reported when the turn ends.
const WRITES = /(?:^|[\s;&|(`])(?:sed\s+(?:-\w*i|--in-place)|perl\s+-\w*i|tee|mv|cp|rm|truncate|dd|patch|install|ln|git\s+(?:checkout|restore|apply|reset|rm|mv|stash))(?=\s)|>|(?:^|[\s;&|(])(?:sh|bash|zsh)\s+-\w*c\b|(?:^|[\s;&|(])(?:node|python3?|ruby|perl)\s+(?:-e|-c|-)(?=\s|$)/;
const REWRITES_BASELINE = /--(?:fix-baseline|write-baseline|pin|grandfather)\b/;
const WORD_BREAK = /[\s'"`;|&<>()=,]+/;

// Packages. An install changes package.json without naming it, and `npx` changes nothing at all, so neither is seen by
// WRITES. The manager's name counts anywhere in the command (after env, time, a path) except inside a quoted sentence,
// such as a commit message; what is quoted for `sh -c` is a command and is read.
const PACKAGE_MANAGER = /(?:^|[\s;&|(`/])(npm|pnpm|yarn|bun|npx|pnpx|bunx)(?=\s)([^;&|)`\n]*)/g;
const RUNS_TEXT = /(?:^|[\s;&|(/])(?:ba|z)?sh\s+-\w*c\s/;
const QUOTED = /"[^"]*"|'[^']*'/g;
const INSTALLS = /^(?:install|install-test|i|in|it|add|create|init|dlx|link|exec|x)$/;
const TAKES_VALUE = /^(?:--prefix|--dir|--cwd|--workspace|--filter|--omit|--include|--tag|--loglevel|-C)$/;

const words = (text) => text.replace(/\d?>+\s*\S*/g, ' ').split(/[\s'"]+/).filter(Boolean)
  .filter((w, i, all) => !TAKES_VALUE.test(w) && !TAKES_VALUE.test(all[i - 1] ?? ''));
// A bare name can be looked up in node_modules. With a version, a path or an address, nothing here says the project has it.
const BARE_NAME = /^(?:@[\w.-]+\/)?\w[\w.-]*$/;

// What `npx` and its relatives would download: nothing when the project already has it, or when told not to.
function downloads(args, root) {
  // What follows the program's name is for the program: the -p of `npx tsc -p tsconfig.json` names no package.
  const at = args.findIndex((w, i) => !w.startsWith('-') && !/^(?:-p|--package)$/.test(args[i - 1] ?? ''));
  const own = at < 0 ? args : args.slice(0, at);
  if (own.some((w) => /^--no(?:-install)?$/.test(w))) return null;
  const missing = (place) => (spec) => !(BARE_NAME.test(spec) && existsSync(join(root, place, spec)));
  const packages = own.flatMap((w, i) => (/^(?:-p|--package)$/.test(w) ? own[i + 1] ?? [] : w.match(/^(?:-p|--package)=(.+)$/)?.[1] ?? []));
  if (packages.length) return packages.find(missing('node_modules')) ?? null;
  return at < 0 ? null : [args[at]].find(missing('node_modules/.bin')) ?? null;
}

function broughtBy(manager, args, root) {
  const registry = args.find((w) => w.startsWith('--registry'));
  if (registry) return `packages from another source (${registry})`;
  if (/x$/.test(manager)) return downloads(args, root);
  // A word right after a flag may be that flag's value (`--cache /tmp/c`), unless it is one of the verbs.
  const at = args.findIndex((w, i) => !w.startsWith('-') && (INSTALLS.test(w) || !args[i - 1]?.startsWith('-')));
  const [verb, ...rest] = at < 0 ? [] : args.slice(at);
  if (verb === 'exec' || verb === 'x') return downloads(rest, root);
  return INSTALLS.test(verb ?? '') ? rest.find((w) => !w.startsWith('-')) ?? null : null;
}

// The first package a command line would bring into the project or run from the registry; null when there is none.
export function broughtIn(command, root) {
  const text = RUNS_TEXT.test(command) ? command.replace(/["']/g, ' ') : command.replace(QUOTED, (q) => (/\s/.test(q) ? ' ' : q));
  for (const [, manager, rest] of text.matchAll(PACKAGE_MANAGER)) {
    const found = broughtBy(manager, words(rest), root);
    if (found) return found;
  }
  return null;
}

function shellAsk(input, config) {
  const command = shellCommand(input);
  if (!command) return null;
  if (REWRITES_BASELINE.test(command)) return 'this command rewrites a baseline, which is a protected check. A baseline moves when a person decides it does: say why you think it should.';
  const brought = protectedFile(join(config.root, 'package.json'), config) ? broughtIn(command, config.root) : null;
  if (brought) return `this command brings in ${brought}, and its code can run before anyone looks at it. Say what it is for and what else would do; a person decides.`;
  if (!WRITES.test(command)) return null;
  const cwd = input.cwd ?? process.cwd();
  const file = command.split(WORD_BREAK).filter(Boolean).map((w) => resolve(cwd, w)).find((f) => protectedFile(f, config));
  return file ? `this command can change ${relative(config.root, file)}, a protected check (agentHook.protect in harness.config.json). `
    + 'If it disagrees with the code, say which of the two you think is wrong and why; a person decides whether the check changes.' : null;
}

// Guards (agentHook.guards): two commands that cost an agent its session are refused outright, because no person needs
// to weigh them. The line is read as the shell reads it: segments split outside quotes, quotes taken off the words,
// the script of `sh -c` read in its place, and each `cd` followed only where it surely happens.
// shortcut: no $(...), variables or globbing; a path built at run time is not seen.
const SEGMENT = /(?:'[^']*'|"[^"]*"|[^;&|'"]|&(?!&)|\|(?!\|))+|&&|\|\||[;|]/g;
const WORD = /'([^']*)'|"([^"]*)"|(\S+)/g;
const wordsOf = (segment) => [...segment.matchAll(WORD)].map((m) => m[1] ?? m[2] ?? m[3]);
const RUNS_SCRIPT = (w) => /(?:^|\/)(?:ba|z|da)?sh$/.test(w[0] ?? '') && /^-\w*c$/.test(w[1] ?? '');
// The segments of a line, each with the separator after it; the script of `sh -c` in place of that segment.
function segmentsOf(line) {
  const parts = line.match(SEGMENT) ?? [];
  const out = [];
  for (let i = 0; i < parts.length; i += 1) {
    if (/^(?:&&|\|\||[;|])$/.test(parts[i])) continue;
    const words = wordsOf(parts[i]);
    if (RUNS_SCRIPT(words)) out.push(...segmentsOf(words[2] ?? ''));
    else out.push({ words, next: parts[i + 1] ?? '' });
  }
  return out;
}
const scriptOf = (input) => {
  const c = input.tool_input?.command ?? input.tool_input?.cmd;
  if (!Array.isArray(c)) return shellCommand(input);
  return RUNS_SCRIPT(c) ? c[2] ?? '' : c.map((w) => (/[\s;&|]/.test(w) ? `'${w}'` : w)).join(' ');
};
const inside = (dir, parent) => { const r = relative(parent, dir); return !r.startsWith('..') && !isAbsolute(r); };
// Git names worktrees by their real path (/private/var, not /var, on macOS), so the shell's folder is read the same way.
const real = (dir) => (existsSync(dir) ? realpathSync(dir) : dir);
// Git also takes the last components of a worktree's path, when only one worktree ends that way.
function worktreeOf(base, target) {
  const path = real(resolve(base, target));
  const listed = lines(git(base, 'worktree', 'list', '--porcelain')).filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9));
  if (listed.includes(path)) return path;
  const ending = listed.filter((w) => w.endsWith(`/${target.replace(/\/+$/, '')}`));
  return ending.length === 1 ? ending[0] : path;
}
// The worktree a `git [-C dir] worktree remove <path>` segment removes, resolved from where the shell is; null otherwise.
function removedBy(words, cwd) {
  if (words[0] !== 'git') return null;
  const at = words.indexOf('-C');
  if (at > 0 && !words[at + 1]) return null;
  const base = at > 0 ? resolve(cwd, words[at + 1]) : cwd;
  const rest = at > 0 ? words.slice(at + 2) : words.slice(1);
  const target = rest[0] === 'worktree' && rest[1] === 'remove' ? rest.slice(2).find((x) => !x.startsWith('-')) : null;
  return target ? worktreeOf(base, target) : null;
}
// A cd counts only when it surely happens: to a folder that exists, and not followed by `||`.
const moved = (cwd, { words, next }) => (words[0] === 'cd' && words[1] && next !== '||' && existsSync(resolve(cwd, words[1])) ? real(resolve(cwd, words[1])) : cwd);
function removesOwnWorktree(segments, start) {
  let cwd = real(start);
  for (const segment of segments) {
    const gone = removedBy(segment.words, cwd);
    if (gone && inside(cwd, gone)) return gone;
    cwd = moved(cwd, segment);
  }
  return null;
}
const bareSleep = ({ words }) => words[0] === 'sleep' && words.length === 2 && /^[\d.]+[smhd]?$/.test(words[1]);
function guarded(input, config) {
  const guards = config.agentHook.guards ?? [];
  const segments = segmentsOf(scriptOf(input));
  if (!segments.length) return null;
  const gone = guards.includes('worktree-remove') ? removesOwnWorktree(segments, input.cwd ?? process.cwd()) : null;
  if (gone) return `your shell is inside ${gone}, the worktree this removes: once it is gone every later command fails. cd out of it first (cd <main checkout> && git worktree remove ${gone}).`;
  if (guards.includes('sleep') && segments.some(bareSleep)) return 'a bare sleep spends a turn waiting. If you are waiting for something, run it in the background and you are told when it ends; to wait for a condition, loop until it holds.';
  return null;
}

// PreToolUse: an edit to a protected check is not refused, it is put in front of the person (`ask`). The agent can still
// say the test is wrong; it cannot settle that by itself. No check runs here: the edit has not happened yet.
export function beforeEdit(input, config) {
  // The guards are a convenience: one that cannot read the line never stands in the way of the protected-file ask.
  let deny = null;
  try { deny = guarded(input, config); } catch { deny = null; }
  if (deny) return { ...QUIET, deny };
  const file = editedPaths(input).find((f) => protectedFile(f, config));
  const viaShell = file ? null : shellAsk(input, config);
  if (viaShell) return { ...QUIET, ask: viaShell };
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

// SessionStart: remember the commit the session started from, so that a check changed through the shell and committed
// in the same session still shows. Resuming or compacting a session does not move the starting point.
export function atStart(input, config) {
  const m = ['resume', 'compact'].includes(input.source) ? null : memory(config.root);
  const head = m && git(config.root, 'rev-parse', 'HEAD')?.trim();
  if (m) for (const key of Object.keys(m.seen).filter((k) => k.startsWith(BRANCH_SAID) || k === NOT_RUN_SAID)) delete m.seen[key];
  if (head) m.seen['(base)'] = head;
  if (m) m.seen[BRANCHES_AT_START] = localBranches(config.root);
  m?.keep();
  const context = [branchesLeftBehind(config), closureAtStart(input, config), productModelAtStart(config, Boolean(head ?? git(config.root, 'rev-parse', 'HEAD')))].filter(Boolean).join('\n\n');
  return context ? { ...QUIET, context } : QUIET;
}

// Files that differ from the commit the session started from (the last commit when that is unknown or gone), plus new ones.
function changedSince(root, base) {
  const diff = (from) => git(root, 'diff', '--name-only', '--relative', from);
  return [...lines((base && diff(base)) ?? diff('HEAD')), ...lines(git(root, 'ls-files', '--others', '--exclude-standard'))];
}

// Protected checks that differ from where the session started and that nobody approved: changed through the shell, or
// by hand. Each one is said once; it is remembered as seen so the next turn does not repeat it.
export function changedBehind(config) {
  const m = memory(config.root);
  if (!m) return [];
  const names = changedSince(config.root, m.seen['(base)']);
  const found = names.filter((rel) => protectedFile(join(config.root, rel), config) && m.seen[rel] !== hashOf(join(config.root, rel)));
  for (const rel of found) m.seen[rel] = hashOf(join(config.root, rel));
  if (found.length) m.keep();
  return found;
}

// The commit to put a file back from: where the session started, since a plain checkout does nothing once it is committed.
const baseOf = (config) => memory(config.root)?.seen['(base)']?.slice(0, 12) ?? '';
const behindText = (base) => (rel) => `${rel} is a protected check and it changed without a person's yes since the session started (not through an edit tool). `
  + `If you changed it, put it back with \`git checkout ${base ? `${base} ` : ''}-- ${rel}\` and say what you wanted to change and why. If the person changed it, say so and carry on.`;

// A turn that ends on a branch with work the base lacks and no reason on record: said once per branch, so the branch is
// either finished or explained before it is forgotten (agentHook.branches; `ohc branches` is the same check by hand).
const LEFT_OPEN = ['no-reason', 'rejected', 'expired'];
const BRANCH_SAID = '(branch) ';
const plural = (n) => `${n} commit${n === 1 ? '' : 's'}`;
// The reason file travels with merges, so its words reach the agent as one short line, never as lines of their own.
const ranOut = (b) => `${oneLine(b.reason.until, 10)} (${oneLine(b.reason.why, 120)}${b.reason.who ? `; waiting on ${oneLine(b.reason.who, 40)}` : ''})`;

const BEHIND = {
  delete: () => 'finished, still there',
  expired: (b) => `its reason ran out on ${ranOut(b)}`,
  'no-reason': (b, base) => `${plural(b.commits)} not in ${base} and no reason on record`,
  rejected: (b, base) => `${plural(b.commits)} not in ${base}, and its request was closed without merging`,
  unsaved: (b) => `finished, but its worktree holds ${b.worktree.dirty} change${b.worktree.dirty === 1 ? '' : 's'} in no commit`,
  'too-far': (b) => `its date, ${b.reason.until}, is further away than the limit allows`,
};
// A state added later and not described here is still said, by its name: a session must not start by breaking.
const behind = (b, base) => (BEHIND[b.state] ?? (() => b.state))(b, base);

// SessionStart: every branch left behind, not only the one the session is on, so each session starts knowing what is
// unfinished; what ran out goes to the person, who is the one that extends a date.
function branchesLeftBehind(config) {
  const found = config.agentHook.branches ? inspect(config) : null;
  const left = found?.branches.filter((b) => b.state !== 'open') ?? [];
  if (!found || !left.length) return '';
  const expired = left.some((b) => b.state === 'expired');
  return [`Branches left behind in this repository (\`ohc branches\` lists them):`, ...left.map((b) => `- ${b.name}: ${behind(b, found.base)}`),
    `${expired ? 'Tell the person about the ones that ran out in your first reply: only they extend a date. ' : ''}Do not merge or delete a branch on your own.`].join('\n');
}

const BRANCHES_AT_START = '(branches)';
const localBranches = (root) => lines(git(root, 'for-each-ref', '--format=%(refname:short)', 'refs/heads'));

// Branches with work the base lacks and no reason that still holds, that this session answers for: the one that is
// checked out, and the ones it made (they were not there when it started). Each is said once per session; a new
// session forgets what was said, so the notice comes back until the branch is closed.
function unexplained(config) {
  const found = config.agentHook.branches ? inspect(config) : null;
  const m = found ? memory(config.root) : null;
  if (!found || !m) return [];
  const before = m.seen[BRANCHES_AT_START];
  const mine = (b) => b.name === found.current || (Array.isArray(before) && !b.remote && !before.includes(b.name));
  const fresh = found.branches.filter((b) => LEFT_OPEN.includes(b.state) && mine(b) && m.seen[BRANCH_SAID + b.name] !== b.state);
  for (const b of fresh) m.seen[BRANCH_SAID + b.name] = b.state;
  if (fresh.length) m.keep();
  return fresh.map((b) => ({ ...b, base: found.base, here: b.name === found.current }));
}

const WHAT_NOW = {
  expired: () => 'Say so to the person in your reply and let them decide: finish it, delete it, or a new date. Do not move the date yourself.',
  'no-reason': (b, file) => `If the work is done, say what is left to finish it (merge, review, a decision) and do what is yours to do. If it has to stay open, write why and until when in ${file}: `
    + `{ "${b.name}": { "why": "...", "until": "YYYY-MM-DD", "who": "whose move it is" } }.`,
};

function leftOpenText(b, file) {
  const why = b.reason ? `a reason that ran out on ${ranOut(b)}` : 'no reason on record';
  return `${b.here ? 'This turn ends on' : 'This session leaves'} the branch ${b.name}, with ${plural(b.commits)} that ${b.commits === 1 ? 'is' : 'are'} not in ${b.base} and ${why}. `
    + `${WHAT_NOW[b.reason ? 'expired' : 'no-reason'](b, file)} Do not merge or delete a branch on your own.`;
}

export const branchLeftOpen = (config) => unexplained(config).map((b) => leftOpenText(b, settings(config).reasons));

// How many times in a row a failing command sends the agent back before the person is told.
const ROUNDS = 3;
const CHECKED = '(checked)';
const roundsKey = (input) => `(rounds) ${input.session_id ?? ''}`;
// How many times this turn was already sent back, and the tree it was sent back with. Without a repository there is no
// count: once is all it gets.
const roundsSoFar = (input, m) => (input.stop_hook_active && m?.seen[roundsKey(input)]) || { count: 0, tree: null };

// Another round is worth it when there are rounds left and the agent changed something in the last one. An agent that
// ends again on the same tree has said why it stops: what is missing is a decision, and that is the person's.
function worthARound(input, m, before, tree) {
  if (!input.stop_hook_active) return true;
  return Boolean(m) && before.count < ROUNDS && before.tree !== tree;
}

// The state of the working tree: the commit, and the size and date of every file that differs from it or is new. Not the
// content: an untracked file can be a video, and Git lists a repository inside this one as a folder.
function fingerprint(root) {
  const stamp = (rel) => { const s = lstatSync(join(root, rel), { throwIfNoEntry: false }); return `${rel} ${s?.size} ${s?.mtimeMs}`; };
  const files = changedSince(root).map(stamp);
  return createHash('sha256').update([git(root, 'rev-parse', 'HEAD'), ...files].join('\n')).digest('hex');
}

const runAll = (config, run) => (config.agentHook.onStop ?? []).map((cmd) => run(cmd, config.root));

// A command that passes because its tool is missing says so with a line that starts with NOT RUN, and a suite that
// passes without some of its tests says so in its summary. The person hears it once per session: a check that is skipped in silence reads as a check that passed.
const NOT_RUN_SAID = '(not run)';
function notRun(results, m) {
  const said = results.filter((r) => r.ok).flatMap((r) => {
    const skipped = skippedTests(r.output);
    return [...lines(r.output).filter((l) => l.startsWith('NOT RUN')), ...(skipped ? [`NOT RUN: ${skipped} (\`${r.command}\`)`] : [])];
  }).join('\n');
  if (!said || m?.seen[NOT_RUN_SAID] === said) return '';
  if (m) m.seen[NOT_RUN_SAID] = said;
  return said;
}

// Runs agentHook.onStop, unless the tree is the one that last passed or that the person was already told about, and says
// whether a failure goes back to the agent (`again`) or to the person. The rounds are counted per session, inside .git.
function checkTurn(input, config, run) {
  const m = memory(config.root);
  const tree = m && fingerprint(config.root);
  if (m && m.seen[CHECKED] === tree) return { failed: [], again: false, rounds: 0, missing: '' };
  const results = runAll(config, run);
  const failed = results.filter((r) => !r.ok);
  const missing = notRun(results, m);
  const before = roundsSoFar(input, m);
  const again = failed.length > 0 && worthARound(input, m, before, tree);
  if (m) {
    delete m.seen[roundsKey(input)];
    if (again) m.seen[roundsKey(input)] = { count: before.count + 1, tree };
    else m.seen[CHECKED] = tree;
    m.keep();
  }
  return { failed, again, rounds: before.count || 1, missing };
}

const stillRed = (failed, rounds) => `The turn ended in red, and the agent had already been sent back ${rounds === 1 ? 'once' : `${rounds} times`}. Failing: ${failed.map((r) => `\`${r.command}\``).join(', ')}.`;

// Stop: the commands in agentHook.onStop run, and protected checks changed behind the edit tools are reported; either
// hands text back and the agent goes on. What is not a failing command is said only on the first stop of a turn
// (`stop_hook_active` marks the later ones). It never loops: after ROUNDS, or a round that changed no file, the turn
// ends and the person is told.
export function atStop(input, config, { run = runCommand } = {}) {
  const { failed, again, rounds, missing } = checkTurn(input, config, run);
  // A turn that ends here is not asked what is left, but a chat that changed files is still recorded as unclosed.
  if (failed.length && !again) {
    const closing = closureAtStop({ ...input, stop_hook_active: true }, config);
    return { ...QUIET, tell: [stillRed(failed, rounds), missing, closing.tell].filter(Boolean).join('\n') };
  }
  const closing = closureAtStop(input, config);
  // The product's model is asked about only in a turn that is asked what is left, so a quiet turn stays quiet.
  const model = closing.ask ? productModelAtStop(config, changedSince(config.root, memory(config.root)?.seen['(base)'])) : '';
  const first = input.stop_hook_active ? [] : [...changedBehind(config).map(behindText(baseOf(config))), ...branchLeftOpen(config), closing.ask, model].filter(Boolean);
  const said = [...first, ...failed.flatMap((r) => [`\`${r.command}\` fails at the end of the turn:`, ...tail(r)])];
  const answer = said.length ? { code: HOOK_BLOCK, message: said.join('\n') } : QUIET;
  const tell = [missing, closing.tell].filter(Boolean).join('\n');
  return tell ? { ...answer, tell } : answer;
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

const BY_EVENT = { PreToolUse: beforeEdit, Stop: atStop, SessionStart: atStart };
const afterApproved = (input, config, deps) => { approve(input, config); return afterEdit(input, config, deps); };

// One script for the three moments: before an edit, after it, and when the turn ends. An input without an event name
// is treated as "after an edit", which is what the hook did before it knew the other two.
export const decide = (input, config, deps = {}) => (BY_EVENT[input.hook_event_name] ?? afterApproved)(input, config, deps);

const write = (stream) => (m) => stream.write(`${m}\n`);

// The hook itself broke (a configuration that does not parse, a gate that threw). Its checks did not run, so nothing
// may pass as if they had: an edit waits for a person, and the turn does not end without the agent being told.
export function broken(input, error) {
  const text = `the agent hook itself failed (${error.message}). Its checks did not run: tell the person, and do not work around it.`;
  const event = input.hook_event_name;
  if (event === 'Stop') return input.stop_hook_active ? QUIET : { code: HOOK_BLOCK, message: text };
  if (event === 'SessionStart' || !editedPaths(input).length) return QUIET;
  return event === 'PreToolUse' ? { ...QUIET, ask: text } : { code: HOOK_BLOCK, message: text };
}

const reply = (out, value) => out(JSON.stringify(value));

// How each answer reaches the agent. Codex has no "ask", so there a protected check is denied and the reason says who
// decides. At the end of a turn the block goes out as a decision on stdout: Claude Code reads "No such file" on a Stop
// hook's stderr as a missing script and lets the turn end, and that text is exactly what a failing test may print.
/** @param {{ code: number, message: string, ask?: string, deny?: string, context?: string, tell?: string }} result @param {any} input @param {{ agent?: string, out: (m: string) => void, err: (m: string) => void }} io */
export function emit({ code, message, ask, deny, context, tell }, input, { agent, out, err }) {
  if (context) reply(out, { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context } });
  if (deny) { reply(out, { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: deny } }); return EXIT.ok; }
  // `systemMessage` is shown to the person, not to the agent, in Claude Code and in Codex.
  const toPerson = tell ? { systemMessage: tell } : {};
  if (ask) {
    reply(out, { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: agent === 'codex' ? 'deny' : 'ask', permissionDecisionReason: ask } });
    return EXIT.ok;
  }
  if (code === HOOK_BLOCK && input.hook_event_name === 'Stop') { reply(out, { decision: 'block', reason: message, ...toPerson }); return EXIT.ok; }
  if (tell) reply(out, toPerson);
  if (message) err(message);
  return code;
}

/** @param {{ stdin?: string, env?: Record<string, string | undefined>, err?: (m: string) => void, out?: (m: string) => void, config?: any, agent?: string }} [options] */
export async function runHook({ stdin, env = process.env, err = write(process.stderr), out = write(process.stdout), config, agent } = {}) {
  if (disabled(env)) return EXIT.ok;
  const input = parseInput(stdin);
  let result;
  try {
    result = await decide(input, config ?? loadConfig({ cwd: input.cwd ?? process.cwd() }));
  } catch (error) {
    result = broken(input, error);
  }
  return emit(result, input, { agent, out, err });
}
