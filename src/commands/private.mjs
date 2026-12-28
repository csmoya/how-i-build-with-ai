// ohc private: nothing private goes out with a push. The names that must not be published (a company, a client, a
// person, an internal tool) are listed in a file that stays on this machine, Git-ignored, so the list is never
// published itself. Every term is looked for in what a push would send: each tracked file, by name and by line, and each
// commit the base branch on the remote does not have yet, by its message and every line it adds, because a line added
// and removed before the push still goes out in its history.
//
//   ohc private
//
// A finding says where, and which line of the list matched; it never prints the term. Case does not count. A term of six
// characters or more matches inside any word; a shorter one only as a whole word.
// shortcut: it reads the commits of the branch checked out, not every ref a push sends; read git's refs when that matters.
// Exit 1 when a term would be published, or when the list itself is not kept out of Git; 2 when there is no list, it holds
// no term, a term is too short to mean anything, or this is no Git repository.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, relative } from 'node:path';
import { parseFlags, EXIT } from '../args.mjs';

const MIN_LENGTH = 3;
const ANYWHERE = 6;

const git = (root, ...args) => {
  const r = spawnSync('git', ['-c', 'core.quotepath=off', ...args], { cwd: root, encoding: 'utf8', maxBuffer: 2 ** 28 });
  return r.status === 0 ? r.stdout : null;
};

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The terms of the list, with the line each one is on: what a finding names instead of the term.
export function readTerms(text) {
  return text.split('\n').map((l, i) => ({ term: l.trim(), line: i + 1 })).filter((t) => t.term && !t.term.startsWith('#'))
    .map((t) => ({ ...t, re: new RegExp(t.term.length >= ANYWHERE ? escape(t.term) : `(?<![\\p{L}\\p{N}])${escape(t.term)}(?![\\p{L}\\p{N}])`, 'iu') }));
}

const matching = (text, terms) => terms.filter((t) => t.re.test(text));

function inFile(top, file, terms) {
  const found = matching(file, terms).map((t) => ({ where: `${file} (its name)`, t }));
  const path = join(top, file);
  if (!existsSync(path) || !statSync(path).isFile()) return found;
  const bytes = readFileSync(path);
  if (bytes.includes(0)) return found;
  bytes.toString('utf8').split('\n').forEach((line, i) => found.push(...matching(line, terms).map((t) => ({ where: `${file}:${i + 1}`, t }))));
  return found;
}

// Commits a push would send: the ones the remote's base branch does not hold, or all of them when there is none.
function unpushed(top, base) {
  const range = git(top, 'rev-parse', '--verify', '-q', `origin/${base}`) ? `origin/${base}..HEAD` : 'HEAD';
  return (git(top, 'rev-list', '--abbrev-commit', range) ?? '').split('\n').filter(Boolean);
}

function inCommit(top, sha, terms) {
  const found = matching(git(top, 'log', '-1', '--format=%B', sha) ?? '', terms).map((t) => ({ where: `commit ${sha} message`, t }));
  let file = '';
  for (const line of (git(top, 'show', '--format=', '--unified=0', '--no-color', '--no-ext-diff', '--diff-merges=first-parent', sha) ?? '').split('\n')) {
    if (line.startsWith('+++ ')) file = line.replace(/^\+\+\+ (b\/)?/, '');
    else if (line.startsWith('+')) found.push(...matching(line.slice(1), terms).map((t) => ({ where: `commit ${sha} adds to ${file}`, t })));
  }
  return found;
}

// Why the list cannot be read, or null. `fail` is a list that would be published; the rest could not be measured.
function listProblem(top, path, rel) {
  if (!existsSync(path)) return { code: EXIT.notMeasured, say: `private: no list of private terms at ${rel}: one per line, # for comments, kept out of Git (.gitignore). Could not measure.` };
  if (git(top, 'ls-files', '--error-unmatch', '--', path) !== null) return { code: EXIT.failed, say: `PRIVATE  ${rel} is in Git, so every term in it would be published · git rm --cached ${rel} and add it to .gitignore` };
  if (git(top, 'check-ignore', '-q', '--', path) === null) return { code: EXIT.failed, say: `PRIVATE  ${rel} is not ignored by Git, so one git add -A publishes it · add it to .gitignore` };
  return null;
}

const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** @param {string[]} argv @param {{ config: any, out: any }} context */
export async function run(argv, { config, out }) {
  parseFlags(argv, {});
  const top = git(config.root, 'rev-parse', '--show-toplevel')?.trim();
  if (!top) { out.error('private: not a Git repository; could not measure.'); return EXIT.notMeasured; }
  const path = config.at(config.private.terms);
  const rel = relative(config.root, path);
  const problem = listProblem(top, path, rel);
  if (problem) { out.error(problem.say); return problem.code; }
  const terms = readTerms(readFileSync(path, 'utf8'));
  if (!terms.length) { out.error(`private: ${rel} lists no terms; could not measure.`); return EXIT.notMeasured; }
  const short = terms.find((t) => t.term.length < MIN_LENGTH);
  if (short) { out.error(`private: line ${short.line} of ${rel} has fewer than ${MIN_LENGTH} characters, too common to mean anything; could not measure.`); return EXIT.notMeasured; }
  const files = (git(top, 'ls-files', '-z') ?? '').split('\0').filter(Boolean);
  const commits = unpushed(top, config.branches.base);
  const found = [...files.flatMap((f) => inFile(top, f, terms)), ...commits.flatMap((sha) => inCommit(top, sha, terms))];
  const lines = [...new Set(found.map(({ where, t }) => `PRIVATE  ${where} · line ${t.line} of ${rel}`))];
  for (const line of lines) out.log(line);
  out.log(`Private · ${plural(terms.length, 'term')} · ${plural(files.length, 'file')} · ${plural(commits.length, 'commit')} not pushed · ${lines.length ? `${lines.length} found` : 'nothing found'}`);
  if (lines.length) out.error('Take each one out before pushing. A commit already made needs rewriting (git commit --amend, or a rebase): the push sends its history too.');
  return lines.length ? EXIT.failed : EXIT.ok;
}
