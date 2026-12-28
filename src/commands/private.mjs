// ohc private: nothing private goes out with a push. The names that must not be published (a company, a client, a
// person, an internal tool) are listed in a file that stays on this machine, Git-ignored, so the list is never
// published itself. Every term is looked for in two places:
//   - the tracked files as they are on disk, by name and line by line;
//   - every Git object the remote does not have yet, whole: each version of each file, each name a folder holds, each commit (its
//     message, author and committer) and each annotated tag. A line added and removed before the push still goes out.
//
//   ohc private [--remote NAME SHA...]
//
// The pre-push hook passes the remote and the commits it is about to send. Without them it reads HEAD against every
// remote-tracking branch. A finding says where, with any term in a file name masked, and which line of the list matched;
// it never prints a term. Case and accents do not count. A term of six characters or more matches inside any word; a
// shorter one only as a whole word.
// Exit 1 when a term would be published, or when the list itself is not kept out of Git; 2 when there is no list, it holds
// no term, a term is too short to mean anything, or something could not be read.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, relative } from 'node:path';
import { parseFlags, EXIT } from '../args.mjs';

const MIN_LENGTH = 3;
const ANYWHERE = 6;
const MASK = '***';

class Unread extends Error {}

/** @returns {Buffer | null} */
function gitBytes(root, args, { input = undefined, buffer = 2 ** 26 } = {}) {
  const r = spawnSync('git', ['-c', 'core.quotepath=off', ...args], { cwd: root, input, maxBuffer: buffer });
  return r.status === 0 && !r.error ? r.stdout : null;
}
/** @returns {string | null} */
const git = (root, args, options = {}) => gitBytes(root, args, options)?.toString('utf8') ?? null;
const unread = () => new Unread('could not read what the push sends from Git');
/** @returns {string} */
const mustGit = (root, args, options = {}) => { const out = git(root, args, options); if (out === null) throw unread(); return out; };

// Case, accents and the way an accent is encoded do not hide a term: "Pérez", "perez" and "Pe\u0301rez" are one.
const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The terms of the list, with the line each one is on: what a finding names instead of the term.
export function readTerms(text) {
  // trim() also drops a byte order mark and the CR of a list written on Windows.
  return text.split('\n').map((l, i) => ({ term: l.trim(), line: i + 1 })).filter((t) => t.term && !t.term.startsWith('#'))
    .map((t) => {
      const p = escape(plain(t.term));
      return { ...t, re: new RegExp(t.term.length >= ANYWHERE ? p : `(?<![\\p{L}\\p{N}])${p}(?![\\p{L}\\p{N}])`, 'gu') };
    });
}

const matching = (text, terms) => { const p = plain(text); return terms.filter((t) => { t.re.lastIndex = 0; return t.re.test(p); }); };
// A file name may hold a line break or a tab: it is shown escaped, so one finding stays on one line.
const oneLine = (s) => s.replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');
function masked(name, terms) {
  const p = plain(name);
  const hidden = terms.reduce((s, t) => s.replace(t.re, MASK), p);
  return oneLine(hidden === p ? name : hidden);
}

// Bytes as text: UTF-16 by its byte order mark; anything else with a zero byte is binary and has no lines to read.
function textOf(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString('utf16le');
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return Buffer.from(bytes.subarray(2)).swap16().toString('utf16le');
  return bytes.includes(0) ? null : bytes.toString('utf8');
}

function inText(where, bytes, terms) {
  const text = textOf(bytes);
  if (text === null) return [];
  return text.split('\n').flatMap((line, i) => matching(line, terms).map((t) => ({ where: `${where}:${i + 1}`, t })));
}

function named(name, terms, label) {
  return matching(name, terms).map((t) => ({ where: `${masked(name, terms)} (${label})`, t }));
}

function inFiles(top, terms) {
  const files = mustGit(top, ['ls-files', '-z']).split('\0').filter(Boolean);
  const found = files.flatMap((file) => {
    const path = join(top, file);
    const own = named(file, terms, 'its name');
    if (!existsSync(path) || !statSync(path).isFile()) return own;
    let bytes;
    try { bytes = readFileSync(path); } catch { throw new Unread(`could not read ${masked(file, terms)}`); }
    return [...own, ...inText(masked(file, terms), bytes, terms)];
  });
  return { files: files.length, found };
}

// What the remote does not have yet: the objects reachable from what is sent and from none of its branches.
function newObjects(top, remote, tips) {
  if (!tips.length && git(top, ['rev-parse', '--verify', '-q', 'HEAD']) === null) return [];
  const not = remote ? `--remotes=${remote}` : '--remotes';
  return mustGit(top, ['rev-list', '--objects', ...(tips.length ? tips : ['HEAD']), '--not', not], { buffer: 2 ** 30 })
    .split('\n').filter((l) => /^[0-9a-f]{40}( |$)/.test(l)).map((l) => ({ sha: l.slice(0, 40), name: l.slice(41) }));
}

// Each object's type and bytes, read in one pass: `git cat-file --batch` answers "<sha> <type> <size>\n<bytes>\n".
function contents(top, objects) {
  const input = objects.map((o) => o.sha).join('\n');
  const sizes = mustGit(top, ['cat-file', '--batch-check'], { input }).split('\n').filter(Boolean).map((l) => Number(l.split(' ')[2]) || 0);
  const out = gitBytes(top, ['cat-file', '--batch'], { input, buffer: sizes.reduce((a, b) => a + b + 100, 2 ** 20) });
  if (out === null) throw unread();
  const read = [];
  for (let at = 0; at < out.length;) {
    const end = out.indexOf(10, at);
    const [, type, size] = out.subarray(at, end).toString().split(' ');
    read.push({ type, bytes: out.subarray(end + 1, end + 1 + Number(size)) });
    at = end + 2 + Number(size);
  }
  return read;
}

// The names a folder holds. A new folder object is how Git records any name that is new, renamed or moved, even when the
// content under it is already on the remote: "<mode> <name>\0<20-byte id>", one after another.
function entries(tree) {
  const names = [];
  for (let at = 0; at < tree.length;) {
    const space = tree.indexOf(32, at), zero = tree.indexOf(0, space);
    names.push(tree.subarray(space + 1, zero).toString('utf8'));
    at = zero + 21;
  }
  return names;
}

function inHistory(top, remote, tips, terms) {
  const objects = newObjects(top, remote, tips);
  if (!objects.length) return { commits: 0, found: [] };
  const read = contents(top, objects);
  if (read.length !== objects.length) throw unread();
  const found = objects.flatMap((o, i) => {
    const { type, bytes } = read[i];
    const short = o.sha.slice(0, 7);
    if (type === 'commit') return inText(`commit ${short}`, bytes, terms).map((f) => ({ ...f, where: `commit ${short}` }));
    if (type === 'tag') return inText(`tag ${short}`, bytes, terms).map((f) => ({ ...f, where: `tag ${short}` }));
    if (type === 'tree') return entries(bytes).flatMap((entry) => named(o.name ? `${o.name}/${entry}` : entry, terms, 'a name not pushed yet'));
    return [...inText(`${masked(o.name, terms)}, a version not pushed yet`, bytes, terms)];
  });
  return { commits: read.filter((r) => r.type === 'commit').length, found };
}

// Why the list cannot be read, or null. `fail` is a list that would be published; the rest could not be measured.
function listProblem(top, path, rel) {
  if (!existsSync(path)) return { code: EXIT.notMeasured, say: `private: no list of private terms at ${rel}: one per line, # for comments, kept out of Git (.gitignore). Could not measure.` };
  if (git(top, ['ls-files', '--error-unmatch', '--', path]) !== null) return { code: EXIT.failed, say: `PRIVATE  ${rel} is in Git, so every term in it would be published · git rm --cached ${rel} and add it to .gitignore` };
  if (git(top, ['check-ignore', '-q', '--', path]) === null) return { code: EXIT.failed, say: `PRIVATE  ${rel} is not ignored by Git, so one git add -A publishes it · add it to .gitignore` };
  return null;
}

function termsFrom(path, rel) {
  const terms = readTerms(readFileSync(path, 'utf8'));
  if (!terms.length) return `${rel} lists no terms`;
  const short = terms.find((t) => t.term.length < MIN_LENGTH);
  return short ? `line ${short.line} of ${rel} has fewer than ${MIN_LENGTH} characters, too common to mean anything` : terms;
}

const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

function scan(top, flags, tips, terms, rel, out) {
  const files = inFiles(top, terms);
  const history = inHistory(top, flags.remote, tips, terms);
  const lines = [...new Set([...files.found, ...history.found].map(({ where, t }) => `PRIVATE  ${where} · line ${t.line} of ${rel}`))];
  for (const line of lines) out.log(line);
  out.log(`Private · ${plural(terms.length, 'term')} · ${plural(files.files, 'file')} · ${plural(history.commits, 'commit')} not pushed · ${lines.length ? `${lines.length} found` : 'nothing found'}`);
  if (lines.length) out.error('Take each one out before pushing. A commit already made needs rewriting (git commit --amend, or a rebase): the push sends its history too.');
  return lines.length ? EXIT.failed : EXIT.ok;
}

/** @param {string[]} argv @param {{ config: any, out: any }} context */
export async function run(argv, { config, out }) {
  const { flags, positionals } = parseFlags(argv, { remote: { type: 'string' } });
  const top = git(config.root, ['rev-parse', '--show-toplevel'])?.trim();
  if (!top) { out.error('private: not a Git repository; could not measure.'); return EXIT.notMeasured; }
  const path = config.at(config.private.terms);
  const rel = relative(config.root, path);
  const problem = listProblem(top, path, rel);
  if (problem) { out.error(problem.say); return problem.code; }
  const terms = termsFrom(path, rel);
  if (typeof terms === 'string') { out.error(`private: ${terms}; could not measure.`); return EXIT.notMeasured; }
  try {
    return scan(top, flags, positionals, terms, rel, out);
  } catch (e) {
    if (!(e instanceof Unread) && !/ENOBUFS|ERR_STRING_TOO_LONG|ERR_BUFFER/.test(String(e.code ?? e.message))) throw e;
    out.error(`private: ${e instanceof Unread ? e.message : 'what the push sends is too large to read'}; could not measure.`);
    return EXIT.notMeasured;
  }
}
