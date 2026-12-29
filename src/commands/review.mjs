// ohc review: a reviewer with a fresh context reads the change before a person does, and a second one checks its findings.
//
//   ohc review [--base main] [--only bugs|security] [--nits] [--resolve <id> --why "..."] [--reset] [--eval [--case name]]
//
// Two passes read the change against the whole repository: one for bugs, one for security. They are the local Claude
// Code CLI with nothing of the session that wrote the change (src/review/ask.mjs), and they are given REVIEW.md, where
// the owners of the code say what a failure is here and what not to comment on. What they report is then sorted:
//   IMPORTANT     on a line the change adds, confirmed by the verifiers (`review.votes`, most of them must agree)
//   PRE-EXISTING  real, on a line the change did not touch: shown, not held against the change
//   NIT           never fails; listed with --nits
// A finding in a file that does not exist was guessed and is dropped. A finding is reported once: later rounds do not
// repeat it. It stays open until its line is rewritten or a person closes it with --resolve and a reason. After
// `review.maxRounds` rounds with findings still open the reviewer stops and sends the author to a person (--reset
// starts over). `--eval` scores the reviewer on the cases in `review.cases`: changes with a known bug, and clean ones.
// Exit 0 nothing open, 1 an important finding is open, 2 could not measure (no answer, or one that could not be read).
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve as resolvePath } from 'node:path';
import { parseFlags, EXIT } from '../args.mjs';
import { reviewOnce } from '../review/core.mjs';
import { reviewerFor } from '../review/ask.mjs';
import { open, changeAgainst, withChange } from '../review/state.mjs';

const OPTIONS = { base: { type: 'string' }, only: { type: 'string' }, nits: { type: 'boolean' }, resolve: { type: 'string' }, why: { type: 'string' }, reset: { type: 'boolean' }, eval: { type: 'boolean' }, case: { type: 'string', multiple: true } };
const KINDS = ['bugs', 'security'];
const MAX_DIFF = 400000;

const settings = (config) => ({ base: 'main', guide: 'REVIEW.md', cli: 'claude', model: 'sonnet', verifier: null, votes: 1, maxRounds: 3, cases: null, timeout: 900, ...config.review });
const CLIS = ['claude', 'codex'];
const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');
const where = (f) => `${f.id} · ${f.file}:${f.line} · ${f.class} · ${f.summary}`;
const stillOpen = (state) => state.reported.filter((f) => f.severity === 'important' && !f.closed && !f.resolved);

function tools(config, s) {
  // The file of a finding comes from a model that read text nobody vouches for: a path that leaves the repository is not looked up.
  const inside = (file) => !isAbsolute(file) && !relative(config.root, resolvePath(config.root, file)).startsWith('..');
  const exists = (file) => inside(file) && existsSync(join(config.root, file));
  const lineOf = (file, line) => (exists(file) ? read(join(config.root, file)).split('\n')[line - 1] : undefined);
  return { exists, textAt: lineOf, guide: read(config.at(s.guide)) };
}

// An earlier finding is closed when the line it was on is no longer in its file: somebody rewrote it.
function closeRewritten(config, state) {
  const gone = stillOpen(state).filter((f) => !read(join(config.root, f.file)).split('\n').some((line) => line.trim() === String(f.text ?? '').trim()));
  for (const f of gone) f.closed = true;
  return gone.length;
}

function resolve(out, store, id, why) {
  const f = stillOpen(store.state).find((x) => x.id === id);
  if (!f || !why) { out.error(`review: ${f ? 'a reason is needed: --why "..."' : `no open finding ${id}`}`); return EXIT.notMeasured; }
  f.resolved = why;
  store.keep();
  out.log(`resolved ${id}: ${why}`);
  return stillOpen(store.state).length ? EXIT.failed : EXIT.ok;
}

function report(out, { round, result, earlier, closed, state, nits }) {
  const of = (severity) => result.findings.filter((f) => f.severity === severity);
  const extra = [[earlier.length, 'still open from earlier rounds'], [result.notConfirmed, 'not confirmed'], [result.guessed, 'in a file that does not exist'],
    [closed, 'closed by a later change'], [state.reported.filter((f) => f.resolved).length, 'resolved by a person']].filter(([n]) => n).map(([n, what]) => ` · ${n} ${what}`).join('');
  out.log(`Review · round ${round} · ${of('important').length} important · ${many(of('nit').length, 'nit')} · ${of('pre-existing').length} pre-existing${extra}`);
  for (const f of of('important')) out.log(`IMPORTANT     ${where(f)}${f.failure ? `\n              breaks when: ${f.failure}` : ''}`);
  for (const f of earlier) out.log(`STILL OPEN   ${where(f)}`);
  for (const f of of('pre-existing')) out.log(`PRE-EXISTING  ${where(f)}`);
  for (const f of nits ? of('nit') : []) out.log(`NIT  ${where(f)}`);
  const open = of('important').length + earlier.length;
  if (!open) out.log('No issues found.');
  return open ? EXIT.failed : EXIT.ok;
}

async function round(out, config, s, store, { diff, kinds, ask, nits }) {
  const { state } = store;
  const closed = closeRewritten(config, state);
  const earlier = stillOpen(state);
  if (state.rounds >= s.maxRounds && earlier.length) {
    store.keep();
    out.error(`${many(state.rounds, 'round')} and ${many(earlier.length, 'finding')} still open. Another round of fixes is not the next step: go over the approach with a person, then ohc review --reset.`);
    for (const f of earlier) out.log(`STILL OPEN   ${where(f)}`);
    return EXIT.failed;
  }
  const result = await reviewOnce({ diff, kinds, votes: s.votes, reported: state.reported, ask, ...tools(config, s) });
  if (!result) {
    const why = ask.lastError;
    const signIn = why && /log ?in|logged in|api key|authenticat|oauth|expired/i.test(why) ? (ask.cli === 'codex' ? ' The Codex CLI is not signed in: run `codex login` and try again.' : ' The Claude Code CLI is not signed in: run `claude auth login` and try again.') : '';
    out.error(`review: could not read the reviewer's answer (no answer, or not the JSON asked for); could not measure.${signIn}${why ? `\n  the CLI said: ${why}` : ''}`);
    return EXIT.notMeasured;
  }
  state.rounds += 1;
  state.reported.push(...result.findings);
  store.keep();
  if (ask.who) out.log(ask.who);
  return report(out, { round: state.rounds, result, earlier, closed, state, nits });
}

const inRange = (f, expect) => f.file === expect.file && f.line >= expect.from && f.line <= expect.to;

function loadCases(config, s) {
  const dir = s.cases ? config.at(s.cases) : null;
  const files = dir && existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : [];
  return files.map((f) => ({ name: basename(f, '.json'), ...JSON.parse(read(join(dir, f))) }));
}

// One case: a bug the reviewer must find where it is, or a clean change it must leave alone. Null: could not read it.
async function scoreCase(c, config, s, { kinds, ask }) {
  const inCopy = (root) => reviewOnce({ diff: c.diff, kinds, votes: s.votes, guide: read(config.at(s.guide)), ask: (prompt, meta) => ask(prompt, { ...meta, root }) })
    .then((result) => ({ result }));
  const read_ = await withChange(config.root, c.diff, inCopy);
  if (!read_) return { ...c, ok: false, stale: true };
  if (read_.failed) return { failed: 'could not make a copy of the repository to read a case in' };
  const important = read_.result?.findings.filter((f) => f.severity === 'important');
  if (!important) return null;
  return { ...c, ok: c.clean ? !important.length : important.some((f) => inRange(f, c.expect)), said: important, notConfirmed: read_.result.notConfirmed };
}

// What the reviewer did say on a case it got wrong: the difference between seeing nothing, looking elsewhere, and
// finding it and being talked out of it by the verifier.
const itSaid = (c) => `        it reported ${c.said.length ? c.said.map((f) => `${f.file}:${f.line} ${f.class}`).join(', ') : 'nothing'}${c.notConfirmed ? ` · ${c.notConfirmed} not confirmed` : ''}`;

// The reviewer against changes whose answer is known.
async function evaluate(out, config, s, job, only = []) {
  const cases = loadCases(config, s).filter((c) => !only.length || only.includes(c.name));
  if (!cases.length) { out.error('review: no cases to score the reviewer on (review.cases); could not measure.'); return EXIT.notMeasured; }
  const scored = [];
  for (const c of cases) scored.push(await scoreCase(c, config, s, job));
  const failed = scored.find((c) => !c || c.failed);
  if (failed !== undefined) { out.error(`review: ${failed?.failed ?? 'could not read the reviewer\'s answer on a case'}; could not measure.`); return EXIT.notMeasured; }
  return sayScore(out, scored);
}

function sayScore(out, scored) {
  const live = scored.filter((c) => !c.stale);
  const bugs = live.filter((c) => !c.clean);
  const clean = live.filter((c) => c.clean);
  const wrong = live.filter((c) => !c.ok);
  out.log(`Reviewer · caught ${bugs.filter((c) => c.ok).length} of ${bugs.length} · ${many(clean.filter((c) => !c.ok).length, 'false alarm')} on ${clean.length} clean change${clean.length === 1 ? '' : 's'}`);
  for (const c of wrong) out.log(`${c.clean ? 'FALSE ALARM' : 'MISSED '} ${c.name} · ${c.why}\n${itSaid(c)}`);
  for (const c of scored.filter((x) => x.stale)) out.log(`STALE   ${c.name} · its change no longer applies to the code; write it again or delete it`);
  return wrong.length || live.length < scored.length ? EXIT.failed : EXIT.ok;
}

// The change to review, or the reason there is none to read: { diff } or { code } with what was said.
function change(out, config, base) {
  const diff = changeAgainst(config.root, base);
  if (diff === null) { out.error(`review: no ${base} to compare with; could not measure.`); return { code: EXIT.notMeasured }; }
  if (!diff.trim()) { out.log(`Review · nothing changed against ${base}`); return { code: EXIT.ok }; }
  if (diff.length > MAX_DIFF) { out.error(`review: the change is ${diff.length} characters, more than a reviewer reads well (${MAX_DIFF}); split it. Could not measure.`); return { code: EXIT.notMeasured }; }
  return { diff };
}

async function reviewBranch(out, config, s, flags, job) {
  const store = open(config.root);
  if (!store) { out.error('review: not a Git repository; could not measure.'); return EXIT.notMeasured; }
  if (flags.reset) store.reset();
  if (flags.resolve) return resolve(out, store, flags.resolve, flags.why);
  const { diff, code } = change(out, config, flags.base ?? s.base);
  return diff ? round(out, config, s, store, { diff, ...job }) : code;
}

// Who finds and who checks. The verifier defaults to the reviewer; set review.verifier to put the other model on the
// findings, so a change is not marked by the same model that wrote it.
function twoReviewers(config, s, spent) {
  const timeoutMs = s.timeout * 1000;
  const model = s.cli === 'codex' && s.model === 'sonnet' ? null : s.model;  // sonnet is Claude's default, not a Codex model
  const find = reviewerFor({ cli: s.cli, model, root: config.root, timeoutMs, spent });
  const v = s.verifier ? { cli: s.verifier.cli ?? s.cli, model: s.verifier.model ?? null } : { cli: s.cli, model };
  const check = s.verifier ? reviewerFor({ ...v, root: config.root, timeoutMs, spent }) : find;
  /** @type {any} */
  const ask = (prompt, meta = {}) => {
    const who = meta.kind === 'verify' ? check : find;
    return who(prompt, meta).then((text) => { if (text === null) { ask.lastError = who.lastError; ask.cli = who === check ? v.cli : s.cli; } return text; });
  };
  if (s.verifier) ask.who = `found by ${s.cli} · checked by ${v.cli}`;
  return ask;
}

/** @param {string[]} argv @param {{ config: any, out: any, ask?: (prompt: string, meta: { kind: string, root?: string }) => Promise<string | null> }} context */
export async function run(argv, { config, out, ask }) {
  const { flags } = parseFlags(argv, OPTIONS);
  const s = settings(config);
  const spent = { usd: 0 };
  const bad = [s.cli, s.verifier?.cli ?? s.cli].find((c) => !CLIS.includes(c));
  if (bad !== undefined) { out.error(`review: review.cli must be claude or codex, not ${bad}; could not measure.`); return EXIT.notMeasured; }
  const job = { kinds: KINDS.includes(flags.only) ? [flags.only] : KINDS, nits: flags.nits, ask: ask ?? twoReviewers(config, s, spent) };
  const code = await (flags.eval ? evaluate(out, config, s, job, flags.case) : reviewBranch(out, config, s, flags, job));
  if (spent.usd) out.log(`cost ${spent.usd.toFixed(2)} $`);
  return code;
}
