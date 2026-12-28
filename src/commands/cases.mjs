// ohc cases: from real usage to test cases. It reads, through an adapter module named in the config (cases.adapter),
// what production telemetry knows about the tools: the feedback agents left, the per-account event trace (calls and
// errors with a tool name and a timestamp, never content) and the server 5xx alerts. It PROPOSES which cases are
// missing in the harness, ranked and classified by where each gets fixed. It writes no tests.
//
//   ohc cases [--days 28] [--gate] [--json] [--adapter path.mjs] [--date YYYY-MM-DD]
//
// The adapter exports `readCases({ days, since })` and returns
//   { feedback: [{ id, kind, tool, tried, happened, repro, workaround, client, who, at }],
//     accounts: [{ id, events: [{ at, tool, error, message, ms, session, client, brake }] }],
//     alerts:   [{ route, count, day }],
//     summary:  { calls } }                       optional: what the daily summary says, to cross-check the trace
// Account ids may be anything (they are aliased c1, c2... before the report is written; the report never has emails).
// The report goes to cases.outDir, which must be outside version control. cases.resolved lists proposals already
// turned into a test, so they are not proposed again unless they come back.
//
// Exit codes: 0 ok · 1 --gate and there are unresolved defects or a resolved case came back · 2 could not measure (no adapter, or it failed).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseFlags, toNumber, EXIT } from '../args.mjs';
import { propose } from '../cases/propose.mjs';
import { anonymise, render, titleOf, scrub } from '../cases/report.mjs';

const OPTIONS = { adapter: { type: 'string' }, days: { type: 'string' }, gate: { type: 'boolean' }, json: { type: 'boolean' }, date: { type: 'string' } };
const MAX_DAYS = 365;

export const daysFrom = (flag, fallback) => Math.min(Math.max(Math.trunc(toNumber(flag, fallback)) || fallback, 1), MAX_DAYS);

// The adapter counts whole days from midnight UTC of the first one, so the trace and a daily summary cover the same days.
export const sinceOf = (today, days) => `${new Date(Date.parse(`${today}T00:00:00Z`) - (days - 1) * 86400e3).toISOString().slice(0, 10)}T00:00:00.000Z`;

function readResolved(path) {
  return path && existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : [];
}

async function readAdapter(config, flags, query) {
  const path = flags.adapter ?? config.cases.adapter;
  if (!path) return { error: 'no adapter: set cases.adapter in harness.config.json (a module that exports readCases) or pass --adapter' };
  try {
    const adapter = await import(pathToFileURL(config.at(path)).href);
    return { data: await adapter.readCases(query) };
  } catch (e) {
    return { error: `the adapter could not read usage: ${e.message}` };
  }
}

// What --gate stops on: an open defect, and any case that came back after it was resolved (its fix did not hold).
export const unresolvedDefects = (result) => result.proposals.filter((p) => !p.resolved && (p.class === 'defect' || p.reopened));

function writeReport(config, result, md, { today, json }) {
  const dir = config.at(config.cases.outDir);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `cases-${today}.md`);
  writeFileSync(file, md);
  if (json) writeFileSync(file.replace(/\.md$/, '.json'), scrub(JSON.stringify(result, (k, v) => (v instanceof Set ? [...v] : v), 2)));
  return relative(config.root, file);
}

function summaryOut(result, file, out) {
  const open = result.proposals.filter((p) => !p.resolved);
  for (const p of open) {
    out.log(`${p.reopened ? 'REOPENED ' : ''}${String(p.n).padStart(2)}. [${p.class}] ${scrub(titleOf(p))} · ${p.times}x, ${p.accounts} accounts`);
  }
  if (!open.length) out.log('Nothing to propose.');
  out.log(`Already resolved and not back: ${result.proposals.length - open.length}.`);
  if (result.slow.length) out.log(`Slow calls reported apart: ${result.slow.length} ${result.slow.length === 1 ? 'tool' : 'tools'}.`);
  out.log(`\nReport: ${file}`);
}

export async function run(argv, { config, out }) {
  const { flags } = parseFlags(argv, OPTIONS);
  const settings = config.cases;
  const days = daysFrom(flags.days, settings.days);
  const today = flags.date ?? new Date().toISOString().slice(0, 10);
  const { data, error } = await readAdapter(config, flags, { days, since: sinceOf(today, days) });
  if (error) { out.error(`ohc cases: ${error}`); return EXIT.notMeasured; }
  const resolved = readResolved(config.at(settings.resolved));
  const result = propose({ ...anonymise(data), resolved }, settings);
  const file = writeReport(config, result, render(result, { days, today }), { today, json: flags.json });
  summaryOut(result, file, out);
  const defects = unresolvedDefects(result);
  if (flags.gate && defects.length) {
    const back = defects.filter((p) => p.reopened).length;
    out.error(`ohc cases: ${defects.length} unresolved defect${defects.length === 1 ? '' : 's'}${back ? `, ${back} of them back after a fix that did not hold` : ''}: turn each into a test before fixing it, then list it in ${settings.resolved}`);
    return EXIT.failed;
  }
  return EXIT.ok;
}
