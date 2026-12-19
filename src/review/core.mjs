// The parts of a review that do not need a model: which lines a change adds, what the reviewer is asked, how its answer
// is read, and which of its findings count against the change. The model is a function passed in (`ask`), so every
// rule here is tested with a scripted one.
import { createHash } from 'node:crypto';

const FILE = /^\+\+\+ b\/(.+)$/;
const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)/;
const header = (row) => ({ file: FILE.exec(row)?.[1], start: HUNK.exec(row)?.[1] });
// What a row inside a hunk does to the line counter of the new file: added lines and context lines move it on.
const kindOf = (row) => (row.startsWith('+') ? 'added' : row.startsWith('-') || row.startsWith('\\') ? 'gone' : 'context');

// file -> (line number in the new file -> text), for every line the diff adds.
export function addedLines(diff) {
  const files = new Map();
  /** @type {Map<number, string> | null} */
  let lines = null;
  let at = 0;
  for (const row of diff.split('\n')) {
    const { file, start } = header(row);
    if (row.startsWith('+++ ')) { lines = file ? new Map() : null; if (file) files.set(file, lines); continue; }
    if (start) { at = Number(start); continue; }
    if (!lines || row.startsWith('---') || kindOf(row) === 'gone') continue;
    if (kindOf(row) === 'added') lines.set(at, row.slice(1));
    at += 1;
  }
  return files;
}

// The lines a finding can be held against the change for: the ones it adds, and the ones on either side of what it
// removes (a change that deletes a check adds no line, and the bug is in what is left). file -> (line -> text or undefined).
export function touchedLines(diff) {
  const files = addedLines(diff);
  let lines = null;
  let at = 0;
  const besideRemoved = () => { for (const n of [at - 1, at]) if (n > 0 && !lines.has(n)) lines.set(n, undefined); };
  for (const row of diff.split('\n')) {
    const { file, start } = header(row);
    if (row.startsWith('+++ ')) lines = files.get(file) ?? null;
    else if (start) at = Number(start);
    else if (lines && !row.startsWith('---')) { if (kindOf(row) === 'gone') besideRemoved(); else at += 1; }
  }
  return files;
}

const SEVERITIES = ['important', 'nit'];
const wellFormed = (f) => f && typeof f.file === 'string' && Number.isInteger(f.line) && SEVERITIES.includes(f.severity) && typeof f.summary === 'string';
const tidy = (f) => ({ file: f.file, line: f.line, severity: f.severity, class: String(f.class ?? 'bug'), summary: f.summary, failure: String(f.failure ?? '') });

// The JSON object in an answer, whatever prose or fence is around it; null when it is not there.
function objectIn(text) {
  const from = String(text ?? '').indexOf('{');
  const to = String(text ?? '').lastIndexOf('}');
  try { return from >= 0 && to > from ? JSON.parse(String(text).slice(from, to + 1)) : null; } catch { return null; }
}

// The findings of an answer, or null when the answer is not what was asked for. One malformed finding spoils the
// answer: a reviewer that cannot say where is not one to trust on what.
export function parseFindings(text) {
  const list = objectIn(text)?.findings;
  return Array.isArray(list) && list.every(wellFormed) ? list.map(tidy) : null;
}

export function parseVerdicts(text) {
  const list = objectIn(text)?.verdicts;
  return Array.isArray(list) ? new Map(list.map((v) => [String(v.id), v.confirmed === true])) : null;
}

// The same finding gets the same id in every round: its file, its kind and the text of its line, not the line number,
// which moves when anything above it changes.
export const idOf = (f, text) => createHash('sha1').update(`${f.file}\n${f.class}\n${(text ?? String(f.line)).trim()}`).digest('hex').slice(0, 6);

const ANSWER = 'Answer with JSON only, in this shape: {"findings": [{"file": "path/from/the/root", "line": 12, "severity": "important" or "nit", "class": "short-kebab-case-name-of-the-kind-of-problem", '
  + '"summary": "what is wrong, in one sentence", "failure": "the input or state that makes it go wrong, and what happens"}]}. If you find nothing, answer {"findings": []}: that is a good answer.';

const RULES = `Rules:
- Give for each finding a file and a line you have read, never a guessed one. The line is in the file as it is now.
- "important" is something that breaks for a user, loses data or weakens a protection. Everything else is a "nit".
- Name the class of the problem so the author can fix every place it happens, not one line.
- Do not report style, naming or formatting. Do not suggest refactors.
- Say what you found in the change. A problem in code the change did not touch may be reported; say the line it is on.`;

const WHO = {
  bugs: 'You review this change for bugs before a person does. You start with no context: read the files you need to understand what the change does to the rest of the code. Check that it does what it says, that it fits the code around it, and that it breaks nothing else.',
  security: 'You review this change for security, and for nothing else: injection, a secret written or logged, missing authorisation, a path or a command built from input, unsafe parsing of what comes from outside, and a dependency, permission or workflow change that widens access.',
};

const known = (list) => (list.length ? `\nAlready reported, do not report again:\n${list.map((f) => `- ${f.file}:${f.line} ${f.class}: ${f.summary}`).join('\n')}\n` : '');

/** @param {string} kind @param {{ diff: string, guide?: string, reported?: any[] }} context */
export const promptFor = (kind, { diff, guide, reported = [] }) => `${WHO[kind]}

${RULES}
${guide ? `\nWhat the owners of this code ask of a review:\n${guide.trim()}\n` : ''}${known(reported)}
${ANSWER}

The change:
${diff}`;

export const verifyPrompt = (findings, diff) => `Another reviewer reported the findings below on this change. Start with no opinion: read the code and decide, for each one, whether it is real. A finding is confirmed only when you can say which input or state makes it go wrong. One you cannot reproduce by reading is not confirmed.

Answer with JSON only: {"verdicts": [{"id": "the id", "confirmed": true or false, "why": "one sentence"}]}

The findings:
${JSON.stringify(findings.map(({ id, file, line, class: kind, summary, failure }) => ({ id, file, line, class: kind, summary, failure })), null, 1)}

The change:
${diff}`;

// Asks each verifier once and keeps a finding when most of them confirm it. Null when a verifier's answer could not be read.
async function confirmed(findings, diff, { ask, votes }) {
  if (!findings.length) return { kept: [], dropped: 0 };
  const read = (await Promise.all(Array.from({ length: votes }, () => ask(verifyPrompt(findings, diff), { kind: 'verify' })))).map(parseVerdicts);
  const answers = read.flatMap((a) => (a ? [a] : []));
  if (answers.length < read.length) return null;
  const kept = findings.filter((f) => answers.filter((a) => a.get(f.id) === true).length * 2 > votes);
  return { kept, dropped: findings.length - kept.length };
}

// What counts against the change: an important finding on a line the change touches. On any other line it is pre-existing.
function sort(found, { lines, exists, textAt, seen }) {
  const real = found.filter((f) => exists(f.file));
  const all = real.map((f) => {
    const touched = lines.get(f.file)?.has(f.line);
    const severity = f.severity === 'important' && !touched ? 'pre-existing' : f.severity;
    const lineText = lines.get(f.file)?.get(f.line) ?? textAt(f.file, f.line);
    return { ...f, severity, text: lineText, id: idOf(f, lineText) };
  });
  const fresh = all.filter((f, i) => !seen.has(f.id) && all.findIndex((g) => g.id === f.id) === i);
  return { fresh, guessed: found.length - real.length };
}

// One round: every kind of reviewer reads the change, their findings are sorted, and what is not a nit goes to the
// verifiers. Returns null when an answer could not be read, which is "could not measure" and never a pass.
/** @param {{ diff: string, guide?: string, kinds: string[], votes: number, reported?: any[], ask: (prompt: string, meta: { kind: string }) => Promise<string | null>, exists?: (file: string) => boolean, textAt?: (file: string, line: number) => string | undefined }} options */
export async function reviewOnce({ diff, guide, kinds, votes, reported = [], ask, exists = () => true, textAt = () => undefined }) {
  /** @type {any[]} */
  const before = reported;
  const answers = (await Promise.all(kinds.map((kind) => ask(promptFor(kind, { diff, guide, reported }), { kind })))).map(parseFindings);
  if (answers.some((a) => a === null)) return null;
  const { fresh, guessed } = sort(answers.flat(), { lines: touchedLines(diff), exists, textAt, seen: new Set(before.map((f) => f.id)) });
  const nits = fresh.filter((f) => f.severity === 'nit');
  const checked = await confirmed(fresh.filter((f) => f.severity !== 'nit'), diff, { ask, votes });
  return checked && { findings: [...checked.kept, ...nits], notConfirmed: checked.dropped, guessed };
}
