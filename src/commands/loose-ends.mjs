// ohc loose-ends: everything left open, and whose move it is. Reads; changes no file (Git may store objects while it
// compares branches).
//
//   ohc loose-ends [--all] [--json] [--report] [--today YYYY-MM-DD]
//
// Shows only what needs someone: work in no commit or on no remote, chats that changed files and said nothing about what
// is left, branches without a reason (with agentHook.branches), and items of looseEnds.file whose date ran out. Items
// still in date are counted; --all lists them. --json prints every row for a panel. Exit 1 when something needs someone
// (with --json too), 0 otherwise or with --report.
import { parseFlags, EXIT } from '../args.mjs';
import { NotMeasured, looseEnds, overdueChoice, settings } from '../loose-ends.mjs';

const OPTIONS = { all: { type: 'boolean' }, json: { type: 'boolean' }, report: { type: 'boolean' }, today: { type: 'string' } };
const LABEL = { unsaved: 'UNSAVED', unpushed: 'UNPUSHED', unclosed: 'UNCLOSED', branch: 'BRANCH', overdue: 'OVERDUE', invalid: 'INVALID', open: 'open' };

const when = (r) => `${r.kind === 'overdue' ? ` · ran out on ${r.until}` : r.until ? ` · until ${r.until}` : ''}${r.waits ? ` · waits on: ${r.waits}` : ''}`;
export const line = (r) => `${LABEL[r.kind].padEnd(10)} ${r.id ? `${r.id} · ` : ''}${r.what} · ${r.who}'s move${when(r)}${r.chat ? ` · chat ${r.chat}` : ''}${r.transcript ? ` · ${r.transcript}` : ''}`;

function summary(rows) {
  const count = (test) => rows.filter(test).length;
  const parts = [[count((r) => ['unsaved', 'unpushed'].includes(r.kind)), 'that could lose work'], [count((r) => r.kind === 'unclosed'), 'unclosed chats'],
    [count((r) => r.kind === 'branch'), 'branches'], [count((r) => r.kind === 'overdue'), 'overdue'], [count((r) => r.kind === 'invalid'), 'without an owner or a text'], [count((r) => r.kind === 'open'), 'open with an owner']];
  return `Loose ends · ${parts.filter(([n]) => n).map(([n, what]) => `${n} ${what}`).join(' · ')}`;
}

/** @param {string[]} argv @param {{ config: any, out: any }} context */
export async function run(argv, { config, out }) {
  const { flags } = parseFlags(argv, OPTIONS);
  let rows;
  try { rows = looseEnds(config, { today: flags.today }); } catch (e) {
    if (!(e instanceof NotMeasured)) throw e;
    out.error(`loose-ends: ${e.message}`);
    return EXIT.notMeasured;
  }
  const needs = rows.filter((r) => r.exception);
  if (flags.json) out.log(JSON.stringify(rows, null, 2));
  else print(rows, needs, flags.all, out);
  if (!flags.json && rows.some((r) => r.kind === 'overdue')) out.log(overdueChoice(settings(config).ohc));
  return needs.length && !flags.report ? EXIT.failed : EXIT.ok;
}

function print(rows, needs, all, out) {
  if (!needs.length) out.log(`Nothing left open without an owner.${rows.length ? ` ${rows.length} open with an owner and in date (--all lists them).` : ''}`);
  else out.log(summary(rows));
  for (const r of all ? rows : needs) out.log(line(r));
}
