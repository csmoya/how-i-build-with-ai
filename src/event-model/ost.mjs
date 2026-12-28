// The opportunity solution tree: why each slice is built. The event model says what the product promises; the tree
// says which outcome that should move. The chain is outcome → opportunity (a behaviour of the person, with evidence) →
// idea → the slices that build it (`for` on a slice) → their golden promises → the metric, read on its date.
//
// An idea goes into the plan only if it passes four filters, the same for every idea:
//   F1 it acts in time: before the value is lost (`inTime: true`)
//   F2 enough of the cases reach the outcome (`estimate.reach` ≥ ost.minReach)
//   F3 it is worth its effort: cases × reach × effect ≥ ost.thresholds[effort]
//   F4 every number has a source and a date (the estimate and the metric's baseline)
// A missing number means "measure first", and that measurement is the task.
//
// The tree is read from real usage (src/event-model/usage.mjs): when the last reading of the outcome is older than
// `outcome.readEveryDays`, the check fails with OUTCOME UNREAD, and an opportunity that names a reader (`reads`) gets its
// question answered by the traces.
import { READERS, readingOn, outcomeValue, answer } from './usage.mjs';

/** @type {[string, (idea: any, ost: any) => string | null][]} */
const FILTERS = [
  ['F4', (i) => sourced(i)],
  ['F1', (i) => (i.inTime === true ? null : 'it does not act before the value is lost (inTime is not true)')],
  ['F2', (i, ost) => (i.estimate.reach >= (ost.minReach ?? 0.1) ? null : `only ${pct(i.estimate.reach)} of the cases reach the outcome, under ${pct(ost.minReach ?? 0.1)}`)],
  ['F3', (i, ost) => (value(i) >= (ost.thresholds?.[i.effort] ?? Infinity) ? null : `${Math.round(value(i))} ${ost.unit || ''} is under the ${ost.thresholds?.[i.effort] ?? '?'} an effort ${i.effort} has to pay`.replace(/ {2}/, ' '))],
];
const pct = (x) => `${Math.round(100 * x)} %`;
const NUMBERS = ['cases', 'reach', 'effect'];

export const value = (idea) => NUMBERS.reduce((v, k) => v * idea.estimate[k], 1);

function sourced(i) {
  const missing = [];
  if (!i.estimate?.source || !i.estimate?.on) missing.push('the estimate has no source and date');
  if (!i.metric?.baseline?.source || !i.metric?.baseline?.on) missing.push('the metric has no baseline with source and date');
  return missing.length ? missing.join('; ') : null;
}

function missingNumbers(i) {
  const m = [];
  if (!i.effort) m.push('effort (S, M or L)');
  for (const k of NUMBERS) if (typeof i.estimate?.[k] !== 'number') m.push(`estimate.${k}`);
  if (!i.metric?.name || !i.metric?.target || !i.metric?.readAfterDays) m.push('metric name, target and readAfterDays');
  return m;
}

// { passes: true } or { passes: false, verdict: 'measure first' | 'below the bar', why }.
export function filter(idea, ost) {
  const missing = missingNumbers(idea);
  if (missing.length) return { passes: false, verdict: 'measure first', why: `missing ${missing.join(', ')}` };
  for (const [name, test] of FILTERS) {
    const why = test(idea, ost);
    if (why) return { passes: false, verdict: name === 'F4' ? 'measure first' : 'below the bar', filter: name, why };
  }
  return { passes: true };
}

const addDays = (date, days) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
export const readOn = (idea) => (idea.shipped && idea.metric?.readAfterDays ? addDays(idea.shipped, idea.metric.readAfterDays) : null);

// Shipped ideas whose metric was due and nobody read it.
export const unread = (ost, today) => (ost.ideas || []).filter((i) => i.status === 'done' && !i.result && (readOn(i) ?? '9999') <= today);

// Slices that only serve ideas whose metric moved nothing: code to remove rather than to split.
export function noEffectSlices(model) {
  const ideas = new Map((model.ost?.ideas || []).map((i) => [i.id, i]));
  return model.slices.filter((s) => s.for?.length && s.for.every((id) => ideas.get(id)?.result?.verdict === 'no-effect')).map((s) => s.id);
}

// A reason somebody wrote, or ''. The model is edited by hand, so `why` may be anything.
const reason = ({ why }) => (typeof why === 'string' ? why.trim() : '');

// A quantity as people write it: a number and, after it, its unit. Anything else ("better", "1,200", "12 000") is not
// guessed. Nor is "1.200", which is 1200 for some and 1.2 for others; as a JavaScript number it has one reading.
function quantity(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? { n: v, unit: '' } : null;
  const m = /^(-?\d+(?:\.\d+)?)(?![\d.,]|\s*\d)\s*(.*)$/.exec(String(v ?? '').trim());
  return m && !/^-?[1-9]\d{0,2}\.\d{3}$/.test(m[1]) ? { n: Number(m[1]), unit: m[2] } : null;
}

// Did the value get to the target? The baseline says which way the metric should go. Null when they cannot be compared.
function reached(baseline, target, value) {
  const all = [baseline, target, value].flatMap((v) => quantity(v) ?? []);
  if (all.length < 3) return null;
  const units = new Set(all.filter((q) => q.unit || q.n !== 0).map((q) => q.unit)); // 0 needs no unit
  const [from, to, now] = all.map((q) => q.n);
  if (units.size > 1 || from === to) return null;
  return to > from ? now >= to : now <= to;
}

function doubt(i) {
  const { value: v, verdict } = i.result;
  const from = i.metric?.baseline?.value, to = i.metric?.target;
  const got = reached(from, to, v);
  if (got === null) {
    const fix = from !== undefined && from === to ? 'the target is the baseline, so there is no telling which way it should go: correct the target' : 'write the three as a number and the same unit, with no thousands separator';
    return `NOT COMPARED ${i.id} · baseline ${from ?? '?'}, target ${to ?? '?'} and result ${v ?? '?'} cannot be compared, so nothing checks that it ${verdict === 'moved' ? 'moved' : 'had no effect'} · ${fix}, or say why in result.why`;
  }
  if (got === (verdict === 'moved')) return null;
  return `DOUBTFUL ${i.id} · it says ${verdict}, and ${v} ${got ? 'reaches' : 'does not reach'} the target of ${to} (it was ${from}) · correct the verdict, or say why it stands in result.why`;
}

// Verdicts that do not match the target written down before the code, or that cannot be set against it. Said, never
// refused: "moved, but short of the target" is for a person to judge, and result.why keeps the reason.
export const doubtfulResults = (ost) => (ost?.ideas || []).filter((i) => ['moved', 'no-effect'].includes(i.result?.verdict) && !reason(i.result)).map(doubt).filter(Boolean);

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATUS = ['proposed', 'in', 'done', 'out'];

const inPlan = (i) => i.status === 'in' || i.status === 'done';

function resultProblem(result) {
  if (!['moved', 'no-effect', 'unknown'].includes(result.verdict)) return 'a result says moved, no-effect or unknown';
  return result.verdict === 'unknown' && !reason(result) ? 'a result that is unknown says why it cannot be told (result.why)' : null;
}

function planProblems(i, ost) {
  const out = [];
  const f = inPlan(i) ? filter(i, ost) : { passes: true };
  if (!f.passes) out.push(`in the plan without passing the filters (${f.verdict}: ${f.why})`);
  if (i.status === 'done' && !DATE.test(i.shipped || '')) out.push('done ideas say when they shipped (YYYY-MM-DD), so the metric can be read on time');
  const wrong = i.result && resultProblem(i.result);
  if (wrong) out.push(wrong);
  return out;
}

function checkIdea(i, { ost, opportunities, problems }) {
  const out = [];
  if (!opportunities.has(i.opportunity)) out.push(`hangs from no opportunity ("${i.opportunity}"); every idea answers one`);
  if (!STATUS.includes(i.status)) out.push(`status is one of ${STATUS.join(', ')}`);
  for (const p of [...out, ...planProblems(i, ost)]) problems.push(`idea ${i.id}: ${p}`);
}

function checkOpportunities(ost, problems) {
  const ids = new Set();
  for (const o of ost.opportunities || []) {
    ids.add(o.id);
    if (!(o.evidence || []).some((e) => e.source && DATE.test(e.on || ''))) problems.push(`opportunity ${o.id}: a behaviour of the person needs evidence with a source and a date`);
    if (o.reads && !READERS[o.reads]) problems.push(`opportunity ${o.id}: reads "${o.reads}", which is not a reader of src/event-model/usage.mjs (${Object.keys(READERS).join(', ')})`);
  }
  return ids;
}

// The date the outcome metric was last read: its baseline or the latest reading of real usage.
export const lastRead = (ost, readings = []) => [ost.outcome?.baseline?.on, readings.at(-1)?.on].filter(Boolean).sort().at(-1) || null;

function outcomeUnread(ost, readings, today) {
  const every = ost.outcome?.readEveryDays;
  const last = lastRead(ost, readings);
  if (!every || !last || addDays(last, every) >= today) return [];
  return [`OUTCOME UNREAD: "${ost.outcome.metric}" was last read on ${last} and is read every ${every} days; run ohc event-model --read-usage`];
}

function unreadLine(i, readings) {
  const r = readingOn(readings, readOn(i));
  return `UNREAD ${i.id}: its metric was due on ${readOn(i)} and nobody read it; add result { value, on, verdict }, or { on, verdict: 'unknown', why } when it cannot be told${r ? `; the reading of ${r.on} says the outcome was ${outcomeValue(r)}` : ''}`;
}

function checkSlices(model, problems) {
  const ideas = new Set((model.ost.ideas || []).map((i) => i.id));
  for (const s of model.slices) {
    if (!s.for?.length) problems.push(`slice ${s.id}: no idea says why it is built; give it for: [idea]`);
    for (const id of s.for || []) if (!ideas.has(id)) problems.push(`slice ${s.id}: for names ${id}, which is not an idea of the tree`);
  }
}

// Problems with the tree and with the links from the slices to it. Empty when the model has no tree.
export function checkOst(model, { today = new Date().toISOString().slice(0, 10), readings = [] } = {}) {
  const ost = model.ost;
  if (!ost) return [];
  const problems = [];
  if (!ost.outcome?.metric) problems.push('outcome: the tree starts from one outcome with its metric');
  const opportunities = checkOpportunities(ost, problems);
  for (const i of ost.ideas || []) checkIdea(i, { ost, opportunities, problems });
  checkSlices(model, problems);
  for (const i of unread(ost, today)) problems.push(unreadLine(i, readings));
  problems.push(...outcomeUnread(ost, readings, today));
  return problems;
}

// Why a golden promise may be approved: its slice serves an idea in the plan. Null when it may, the reason otherwise.
export function approvalBlock(model, sliceId) {
  if (!model.ost) return null;
  const slice = model.slices.find((s) => s.id === sliceId);
  const ideas = (slice?.for || []).map((id) => model.ost.ideas.find((i) => i.id === id)).filter(Boolean);
  if (ideas.some((i) => inPlan(i) && filter(i, model.ost).passes)) return null;
  return ideas.length ? `its slice serves ${ideas.map((i) => `${i.id} (${i.status})`).join(', ')}, none in the plan` : 'its slice serves no idea of the tree';
}

function resultText(result) {
  const why = reason(result);
  if (result.verdict === 'unknown') return `unknown: ${why || 'no reason given'}`;
  return `${result.verdict} (${result.value})${why ? `: ${why}` : ''}`;
}

function stateOf(i, today) {
  if (i.result) return resultText(i.result);
  const on = readOn(i);
  return on ? `read on ${on}${on <= today ? ' · due' : ''}` : '';
}

function ideaLines(i, model, today) {
  const f = filter(i, model.ost);
  const slices = model.slices.filter((s) => (s.for || []).includes(i.id)).map((s) => s.id);
  const parts = [f.passes ? `passes · ${Math.round(value(i))} ${model.ost.unit || ''}`.trim() : `${f.verdict}: ${f.why}`, stateOf(i, today), slices.length ? `slices ${slices.join(', ')}` : ''];
  return [`    ${i.id.padEnd(9)} ${i.status.padEnd(9)} ${i.title}`, `              ${parts.filter(Boolean).join(' · ')}`];
}

function outcomeLine(ost, readings) {
  const b = ost.outcome.baseline, r = readings.at(-1);
  const parts = [b ? `baseline ${b.value} (${b.source}, ${b.on})` : '', r ? `last reading ${outcomeValue(r)} (${r.source}, ${r.on})` : ''].filter(Boolean);
  return `Outcome: ${ost.outcome.title} · ${ost.outcome.metric}${parts.length ? ` · ${parts.join(' · ')}` : ''}`;
}

// The tree as text, for ohc event-model --ost.
export function treeText(model, today, readings = []) {
  const ost = model.ost;
  const lines = [outcomeLine(ost, readings)];
  const latest = readings.at(-1);
  for (const o of ost.opportunities) {
    lines.push('', `  [${o.id}] ${o.title}`, ...(o.question ? [`      ? ${o.question}`] : []));
    if (o.reads && latest) lines.push(...answer(o.reads, latest).map((x) => `      · ${x}`));
    for (const i of ost.ideas.filter((x) => x.opportunity === o.id)) lines.push(...ideaLines(i, model, today));
  }
  return lines.join('\n');
}
