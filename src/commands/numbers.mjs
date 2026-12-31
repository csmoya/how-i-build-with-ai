// ohc numbers: three figures read from the history of the base branch, to compare how work went before and after a
// change to how you work. It reads Git only and judges nothing: there is no threshold and it always exits 0 when it
// could measure.
//
//   ohc numbers [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--days 21] [--base main]
//
// A commit landed when it is on the first-parent line of the base and was committed inside the window (90 days by
// default); a merge counts as one.
// - taken back: landed commits that a later `git revert` undid (Git writes "This reverts commit <hash>"). A revert by
//   hand, or a fix that undoes a change in other words, is not seen.
// - rework: the lines that landed commits rewrote or deleted while they were less than --days old (by their author
//   date, from git blame on the parent), and how many that is against the lines added in the window. A ratio, not a
//   share: a window that deletes more young code than it adds goes over 100 %. Work rewritten inside a branch before
//   its merge is not seen.
// - to main: from the earliest author date among the commits a landed commit brings in to the moment it was committed
//   on the base. A squash keeps only its own author date, so it reads shorter than the work took.
// Exit 2 outside a Git repository, in a shallow clone, without the base branch, or when any Git read fails: never a zero it did not measure.
import { spawnSync } from 'node:child_process';
import { parseFlags, EXIT, percent } from '../args.mjs';

const OPTIONS = { since: { type: 'string' }, until: { type: 'string' }, days: { type: 'string' }, base: { type: 'string' } };
const DAY = 86400;
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

// Every read must succeed: a failed read counted as empty would print a measured zero.
class NotMeasured extends Error {}
function git(root, args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new NotMeasured(`git ${args[0]} failed: ${(r.stderr || r.error?.message || '').trim().split('\n')[0]}`);
  return r.stdout;
}

// The base becomes a commit hash before anything else reads it, so a value starting with "-" is never an option.
function baseCommit(root, base) {
  if (git(root, ['rev-parse', '--is-shallow-repository']).trim() === 'true') throw new NotMeasured('a shallow clone: the history the figures need is cut off');
  return git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${base}^{commit}`]).trim();
}

const day = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 10);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function landed(root, base, since, until) {
  // A bare date means that day at the current time to Git, so the window is spelled out to whole days.
  const text = git(root, ['log', '--first-parent', '--format=%H|%P|%at|%ct', `--since=${since} 00:00:00`, `--until=${until} 23:59:59`, base, '--']);
  return text.split('\n').filter(Boolean).map((line) => {
    const [hash, parents, authored, committed] = line.split('|');
    return { hash, parent: parents.split(' ')[0] || null, authored: Number(authored), committed: Number(committed) };
  });
}

function revertedHashes(root, base) {
  const text = git(root, ['log', '--format=%B', base, '--']);
  return new Set([...text.matchAll(/This reverts commit ([0-9a-f]{40})/g)].map((m) => m[1]));
}

// The old path of each file a diff touches, in the diff's order, from `git diff --raw -z`: names come NUL-separated,
// exactly as stored, so a space, a tab or a quote in a name needs no unquoting. A new file has no old path.
export function oldPaths(raw) {
  const fields = raw.split('\0');
  const paths = [];
  for (let i = 0; i < fields.length; i++) {
    if (!fields[i].startsWith(':')) continue;
    const status = fields[i].split(' ').at(-1)[0];
    paths.push(status === 'A' ? null : fields[i + 1]);
    i += status === 'R' || status === 'C' ? 2 : 1;
  }
  return paths;
}

// What a commit changed against its first parent: lines added, and the old line ranges it replaced, per old path.
// Each "diff --git" line starts the next file of the raw list; names are never read from the patch text, where Git
// quotes them and a removed line can look like a header.
export function changedRanges(diff, paths) {
  const ranges = new Map();
  let added = 0;
  let file = -1;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) file++;
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
    if (!hunk) continue;
    const path = paths[file];
    const [start, removed, put] = [Number(hunk[1]), Number(hunk[2] ?? 1), Number(hunk[3] ?? 1)];
    added += put;
    if (path && removed) ranges.set(path, [...(ranges.get(path) ?? []), `${start},${start + removed - 1}`]);
  }
  return { added, ranges };
}

// The author date of every line in the ranges, from `git blame --porcelain`.
export function blameDates(porcelain) {
  const dates = new Map();
  const lines = [];
  let current = null;
  for (const line of porcelain.split('\n')) {
    const head = /^([0-9a-f]{40}) \d+ \d+/.exec(line);
    if (head) current = head[1];
    else if (line.startsWith('author-time ')) dates.set(current, Number(line.slice(12)));
    else if (line.startsWith('\t')) lines.push(current);
  }
  return lines.map((sha) => dates.get(sha));
}

function rework(root, commit, days) {
  const pair = [commit.parent ?? EMPTY_TREE, commit.hash];
  const diff = git(root, ['diff', '-U0', '-M', '--no-color', '--no-ext-diff', ...pair]);
  const { added, ranges } = changedRanges(diff, oldPaths(git(root, ['diff', '--raw', '-z', '-M', ...pair])));
  let recent = 0;
  for (const [path, list] of ranges) {
    const porcelain = git(root, ['blame', '--porcelain', ...list.flatMap((r) => ['-L', r]), commit.parent, '--', path]);
    recent += blameDates(porcelain).filter((t) => commit.authored - t < days * DAY).length;
  }
  return { added, recent };
}

function hoursToBase(root, commit) {
  const range = commit.parent ? [commit.hash, `^${commit.parent}`] : [commit.hash];
  const authored = git(root, ['log', '--format=%at', ...range, '--']).split('\n').filter(Boolean).map(Number);
  return (commit.committed - Math.min(commit.authored, ...authored)) / 3600;
}

export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function measure(root, { base: name, since, until, days }) {
  const base = baseCommit(root, name);
  const commits = landed(root, base, since, until);
  const reverted = revertedHashes(root, base);
  const reworked = commits.map((c) => rework(root, c, days));
  return {
    landed: commits.length,
    takenBack: commits.filter((c) => reverted.has(c.hash)).length,
    added: reworked.reduce((n, r) => n + r.added, 0),
    recent: reworked.reduce((n, r) => n + r.recent, 0),
    reworkCommits: reworked.filter((r) => r.recent).length,
    hours: commits.map((c) => hoursToBase(root, c)),
  };
}

const share = (part, whole) => (whole ? percent(part / whole) : '—');

function say(out, m, { base, since, until, days }) {
  out.log(`Numbers · ${base} · ${since} to ${until} · ${plural(m.landed, 'commit')} landed`);
  out.log(`taken back   ${m.takenBack} of ${m.landed} (${share(m.takenBack, m.landed)}) · undone later with git revert`);
  out.log(`rework       ${plural(m.recent, 'line')} rewritten or deleted while under ${days} days old · ${share(m.recent, m.added)} of the ${plural(m.added, 'line')} added · ${plural(m.reworkCommits, 'commit')} did it`);
  out.log(m.hours.length
    ? `to main      median ${median(m.hours).toFixed(1)} h · slowest ${Math.max(...m.hours).toFixed(1)} h · from the first commit authored to the base`
    : 'to main      nothing landed');
}

/** @param {string[]} argv @param {{ config: any, out: any }} context */
export async function run(argv, { config, out }) {
  const { flags } = parseFlags(argv, OPTIONS);
  const now = Date.now() / 1000;
  const window = { base: flags.base ?? config.branches?.base ?? 'main', until: flags.until ?? day(now),
    since: flags.since ?? day(now - 90 * DAY), days: Number(flags.days ?? 21) };
  let m;
  try {
    m = measure(config.root, window);
  } catch (e) {
    if (!(e instanceof NotMeasured)) throw e;
    out.error(`numbers: not a Git repository, no ${window.base} branch, or a Git read failed (${e.message}); could not measure.`);
    return EXIT.notMeasured;
  }
  say(out, m, window);
  return EXIT.ok;
}
