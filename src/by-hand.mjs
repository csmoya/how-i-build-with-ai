// The checks a person runs by hand (`checks.byHand`): which ones this change asks for, and when each one last ran. A
// check with `touches` is asked for when the change touches one of those files and it has not passed on them as they are.
//
// Runs made with `ohc checks --with <name>` are kept in the Git directory, with the content they ran on, for every
// worktree of this clone. `history` names a file where the check keeps its own runs, one JSON line each with { at,
// commit, runs, ok }: it dates the check, and since it may cover only part of it, it never settles the change.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { matcher } from './agent-hook.mjs';
import { readHistory } from './scenarios/history.mjs';

const git = (root, ...args) => {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
};

function recordFile(root) {
  const dir = git(root, 'rev-parse', '--git-common-dir');
  return dir && join(resolve(root, dir), 'ohc-checks.json');
}

function readRecord(root) {
  const file = recordFile(root);
  if (!file || !existsSync(file)) return {};
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return {}; }
}

// What ran by hand just now, on the content the table is tied to. A check that could not measure leaves no record.
export function remember(root, results, content) {
  const ran = results.filter((r) => r.result !== 'NOT RUN');
  const file = ran.length && content ? recordFile(root) : null;
  if (!file) return;
  const entries = ran.map((r) => [r.name, { at: new Date().toISOString(), content, result: r.result === 'passed' ? 'passed' : 'failed' }]);
  writeFileSync(file, JSON.stringify({ ...readRecord(root), ...Object.fromEntries(entries) }));
}

// The last round of a check's own history: every line with the date of the last one.
function fromHistory(path) {
  const rounds = path ? readHistory(path) : [];
  const last = rounds.at(-1);
  if (!last?.at) return null;
  const same = rounds.filter((r) => r.at === last.at);
  const sum = (key) => same.reduce((n, r) => n + r[key], 0);
  return { at: last.at, content: last.commit, result: `${sum('ok')} of ${sum('runs')} passed`, settles: false };
}

function lastRun(config, name, check, record) {
  const own = record[name] && { ...record[name], settles: record[name].result === 'passed' };
  const kept = fromHistory(config.at(check.history));
  return own && (!kept || own.at.slice(0, 19) >= kept.at) ? own : kept;
}

const changedBetween = (root, from, to) => (from && to ? git(root, 'diff', '--name-only', '--relative', '--no-renames', from, to)?.split('\n').filter(Boolean) ?? null : null);

// Files this change touches against the branch it will end up in, or null when there is none to compare with.
export function changedFiles(config, content) {
  const base = config.branches.base;
  const from = git(config.root, 'merge-base', `origin/${base}`, 'HEAD') ?? git(config.root, 'merge-base', base, 'HEAD');
  return changedBetween(config.root, from, content);
}

const files = (n) => `${n} file${n === 1 ? '' : 's'}`;
function sinceText(check, stale) {
  if (!check.touches) return '';
  if (!stale) return '; what changed since cannot be read';
  return stale.length ? `; ${files(stale.length)} it covers changed since` : '; nothing it covers changed since';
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
      last: last ? `last run ${last.at.slice(0, 10)}, ${last.result}${sinceText(check, stale)}` : 'no run on record' };
  });
}
