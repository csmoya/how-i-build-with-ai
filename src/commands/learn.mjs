// ohc learn: a daily loop over real usage that carries what it learns from one day to the next. No model: the same
// counts every day, so nobody writes a throwaway script to read usage again.
//
//   ohc learn [--day YYYY-MM-DD]       read the adapter, store every finished day in learning.history, open a finding
//                                      for each error never seen, flag a finding that came back after its fix, measure
//                                      every fix whose window has closed, and write learning.out. --day picks the day
//                                      the report is about (yesterday by default, in learning.usage.timeZone).
//   ohc learn --add "title" --sign <metric>          a finding by hand (a behaviour, not only an error)
//   ohc learn --expect <id> --metric <m> --direction up|down --since YYYY-MM-DD [--days 7]
//                                      the hypothesis of a fix before it goes out: which metric moves, where, from its
//                                      deploy day, over equal windows. Marks the finding deployed.
//   ohc learn --drop <id> --why "..."  a finding that will not be worked on, with the reason
//
// With learning.model set it reviews the event model first: commits to learning.code since the model last changed, and
// tools used in the window it never names; learning.outside is code left out of the model on purpose, and merges do not count. While either is there a loose end stays open for the agent to update it.
//
// The adapter is learning.usage { module, export, timeZone }, or eventModel.usage when learning has none: the same
// readUsage that --read-usage and --delta call. It returns aliases, never emails. Exit 0, or 2 with no adapter.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseFlags, EXIT, toNumber } from '../args.mjs';
import { readJsonl } from '../jsonl.mjs';
import { dailyCounts, addDays, alertsFor, updateLedger, ledgerDays, measureMatured, expect, shiftDay, gistOf } from '../learning/learn.mjs';
import { reportText, summary } from '../learning/report.mjs';
import { modelReview, keepModelLoose } from '../learning/model.mjs';

const OPTIONS = { day: { type: 'string' }, add: { type: 'string' }, sign: { type: 'string' }, expect: { type: 'string' },
  metric: { type: 'string' }, direction: { type: 'string' }, since: { type: 'string' }, days: { type: 'string' },
  drop: { type: 'string' }, why: { type: 'string' } };

const localDay = (date, timeZone) => date.toLocaleDateString('sv-SE', { timeZone });
// The ledger is written by ohc: comment lines are not kept. One id twice would make an edit change both, so it stops.
function readLedger(file) {
  const ledger = existsSync(file) ? readJsonl(file) : [];
  const twice = ledger.map((f) => f.id).find((id, i, ids) => ids.indexOf(id) !== i);
  if (twice) throw new Error(`${twice} appears twice in ${file}: give one of them another id by hand.`);
  return ledger;
}
function write(file, text) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); }
const ledgerText = (ledger) => ledger.map((f) => JSON.stringify(f)).join('\n') + (ledger.length ? '\n' : '');

function edit(flags, ledger, today) {
  if (flags.add !== undefined) {
    if (!flags.add.trim()) throw new Error('--add needs a title: what was found, in a sentence.');
    if (!flags.sign) throw new Error('--add needs --sign: what the finding is seen by (error:<gist>, tool:<name>, or a metric).');
    const sign = flags.sign.startsWith('error:') ? `error:${gistOf(flags.sign.slice(6))}` : flags.sign;
    const id = `f${Math.max(0, ...ledger.map((f) => Number(String(f.id).slice(1)) || 0)) + 1}`;
    return { ledger: [...ledger, { id, sign, title: flags.add, status: 'open', seen: { first: today, last: today } }], said: `${id} added: ${flags.add}` };
  }
  if (flags.expect) {
    const next = expect(ledger, { id: flags.expect, metric: flags.metric, direction: flags.direction, since: flags.since, days: toNumber(flags.days, 7) });
    const h = next.find((f) => f.id === flags.expect).hypothesis;
    return { ledger: next, said: `${flags.expect}: ${h.metric} should go ${h.direction} from ${h.since}; measured from ${h.check}.` };
  }
  if (!ledger.some((f) => f.id === flags.drop)) throw new Error(`No finding ${flags.drop} in the ledger.`);
  if (!flags.why) throw new Error('--drop needs --why: the reason it will not be worked on.');
  return { ledger: ledger.map((f) => (f.id === flags.drop ? { ...f, status: 'dropped', why: flags.why } : f)), said: `${flags.drop} dropped.` };
}

function editLedger(flags, file, today, out) {
  try {
    const r = edit(flags, readLedger(file), today);
    write(file, ledgerText(r.ledger));
    out.log(r.said);
    return EXIT.ok;
  } catch (e) { out.error(e.message); return EXIT.failed; }
}

/** @param {string[]} argv @param {{ config: any, out: any, now?: Date }} context */
export async function run(argv, { config, out, now = new Date() }) {
  const { flags } = parseFlags(argv, OPTIONS);
  const l = config.learning;
  const usage = l.usage?.module ? l.usage : config.eventModel.usage;
  const timeZone = usage?.timeZone || 'UTC';
  const today = localDay(now, timeZone);
  const ledgerFile = config.at(l.ledger);
  if (flags.add !== undefined || flags.expect || flags.drop) return editLedger(flags, ledgerFile, today, out);
  try {
    return await learnDay({ config, usage, timeZone, today, day: flags.day, ledgerFile, out });
  } catch (e) { out.error(`Could not measure: ${e.message}`); return EXIT.notMeasured; }
}

function reviewModel(config, history, today) {
  const l = config.learning;
  if (!l.model) return null;
  const tools = [...new Set(Object.values(history).flatMap((d) => Object.keys(d.tools || {})))];
  const review = modelReview({ root: config.root, file: l.model, code: l.code, outside: l.outside, tools });
  keepModelLoose(config, review, today);
  return review;
}

async function learnDay({ config, usage, timeZone, today, day: asked, ledgerFile, out }) {
  const l = config.learning;
  if (!usage?.module) { out.error('No usage adapter: set learning.usage { module, export, timeZone } (see docs/reference.md#learn-a-daily-loop-over-real-usage).'); return EXIT.notMeasured; }
  const read = await (await import(pathToFileURL(config.at(usage.module)).href))[usage.export || 'readUsage']();
  const historyFile = config.at(l.history);
  const before = existsSync(historyFile) ? JSON.parse(readFileSync(historyFile, 'utf8')) : {};
  const history = addDays(before, dailyCounts(read.traces || [], timeZone), today, read.windowDays);
  const day = asked || shiftDay(today, -1);
  const alerts = alertsFor(history, day, l);
  // Read after the adapter, which can take a while: an --add or --expect made meanwhile is not lost.
  /** @type {{ ledger: any[], opened: any[], regressions: any[] }} */
  const found = { ledger: readLedger(ledgerFile), opened: [], regressions: [] };
  for (const d of ledgerDays(before, history, day)) {
    const r = updateLedger(found.ledger, history[d], d);
    found.ledger = r.ledger;
    found.opened.push(...r.opened);
    found.regressions.push(...r.regressions);
  }
  const measured = measureMatured(found.ledger, history, l);
  const model = reviewModel(config, history, today);
  write(historyFile, JSON.stringify(history, null, 1) + '\n');
  write(ledgerFile, ledgerText(measured.ledger));
  const result = { day, counts: history[day], alerts, opened: found.opened, regressions: found.regressions, measured: measured.measured, ledger: measured.ledger, today, model };
  write(config.at(l.out), reportText(result));
  for (const line of summary(result, l.out)) out.log(line);
  return EXIT.ok;
}
