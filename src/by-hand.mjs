// The checks a person runs by hand (`checks.byHand`): which ones this change asks for, and when each one last ran. A
// check with `touches` is asked for when the change touches one of those files, unless the same command is on record as
// having passed on them as they are.
//
// Runs made with `ohc checks --with <name>` are kept in the Git directory, with the content they ran on, for every
// worktree of this clone: each belongs to one project folder and to one command. `history` names a file where the check keeps its own runs, one JSON line each with { at,
// commit, runs, ok }: it dates the check, and since it may cover only part of it, it never settles the change.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { matcher } from './agent-hook.mjs';

const git = (root, ...args) => {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
};

// An entry that can match nothing would leave its check out in silence. Returns what is wrong, or null.
export function byHandProblem(config) {
  const outside = (p) => /^(?:\.?\/|\.$)|(?:^|\/)\.\.(?:\/|$)/.test(p);
  const folder = (p) => !p.endsWith('/') && !p.includes('*') && statSync(join(config.root, p), { throwIfNoEntry: false })?.isDirectory();
  for (const [name, { touches = [], history = '' }] of Object.entries(config.checks.byHand)) {
    const at = `checks.byHand.${name}`;
    if (!Array.isArray(touches)) return `${at}.touches is a list of files, folders ending in / or globs`;
    const wrong = [...touches, history].find(outside);
    if (wrong) return `${at}: ${wrong} has to be a path inside the folder of harness.config.json, written without ./ or ../`;
    const bare = touches.find(folder);
    if (bare) return `${at}.touches: ${bare} is a folder, so it ends in /: ${bare}/`;
  }
  return null;
}

function recordFile(root) {
  const dir = git(root, 'rev-parse', '--git-common-dir');
  return dir && join(resolve(root, dir), 'ohc-checks.json');
}
const keyOf = (root, name) => `${git(root, 'rev-parse', '--show-prefix') ?? ''}${name}`;

function readRecord(root) {
  const file = recordFile(root);
  if (!file || !existsSync(file)) return {};
  try { return JSON.parse(readFileSync(file, 'utf8')) ?? {}; } catch { return {}; }
}

// What ran by hand just now, on the content the table is tied to. A check that could not measure leaves no record.
export function remember(root, results, content) {
  const ran = results.filter((r) => r.result !== 'NOT RUN');
  const file = ran.length && content ? recordFile(root) : null;
  if (!file) return;
  const entries = ran.map((r) => [keyOf(root, r.name), { at: new Date().toISOString(), command: r.command, content, result: r.result === 'passed' ? 'passed' : 'failed' }]);
  writeFileSync(file, JSON.stringify({ ...readRecord(root), ...Object.fromEntries(entries) }));
}

const UNREADABLE = { unreadable: true };
const validRound = (r) => typeof r?.at === 'string' && Number.isInteger(r.runs) && Number.isInteger(r.ok);

// The last round of a check's own history: every line with the date of the last one.
function fromHistory(path) {
  if (!path || !existsSync(path)) return null;
  let rounds;
  try { rounds = readFileSync(path, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)); } catch { return UNREADABLE; }
  if (!rounds.length) return null;
  const last = rounds.at(-1);
  const same = rounds.filter((r) => r?.at === last?.at);
  if (!same.every(validRound)) return UNREADABLE;
  const sum = (key) => same.reduce((n, r) => n + r[key], 0);
  return { at: last.at, content: last.commit, result: `${sum('ok')} of ${sum('runs')} passed`, since: 'since that commit', settles: false };
}

function lastRun(config, name, check, record) {
  const mine = record[keyOf(config.root, name)];
  const own = typeof mine?.at === 'string' && mine.command === check.command ? { ...mine, since: 'since', settles: mine.result === 'passed' } : null;
  const kept = fromHistory(config.at(check.history));
  return own && (!kept?.at || own.at.slice(0, 19) >= kept.at) ? own : kept;
}

// With -z a name comes as it is; without it Git quotes and escapes any that is not plain ASCII.
const changedBetween = (root, from, to) => (from && to ? git(root, 'diff', '--name-only', '-z', '--relative', '--no-renames', from, to)?.split('\0').filter(Boolean) ?? null : null);

// Files this change touches against the branch it will end up in, or null when there is none to compare with.
export function changedFiles(config, content) {
  const base = config.branches.base;
  const from = git(config.root, 'merge-base', `origin/${base}`, 'HEAD') ?? git(config.root, 'merge-base', base, 'HEAD');
  return changedBetween(config.root, from, content);
}

const files = (n) => `${n} file${n === 1 ? '' : 's'}`;
function lastText(check, last, stale) {
  if (!last) return 'no run on record';
  if (last.unreadable) return 'its history cannot be read';
  const said = `last run ${last.at.slice(0, 10)}, ${last.result}`;
  if (!check.touches) return said;
  if (!stale) return `${said}; what changed since cannot be read`;
  return `${said}; ${stale.length ? files(stale.length) : 'nothing'} it covers changed ${last.since}`;
}

/** @param {any} config @param {string | null} content @param {string[] | null} changed */
export function byHandStatus(config, content, changed) {
  const record = readRecord(config.root);
  return Object.entries(config.checks.byHand).map(([name, check]) => {
    const covers = (check.touches ?? []).map(matcher);
    const covered = (list) => list?.filter((f) => covers.some((matches) => matches(f))) ?? null;
    const last = lastRun(config, name, check, record);
    const stale = last && covered(changedBetween(config.root, last.content, content));
    const touched = covered(changed) ?? [];
    return { name, check, touched, asked: touched.length > 0 && !(last?.settles && stale?.length === 0),
      last: lastText(check, last, stale) };
  });
}
