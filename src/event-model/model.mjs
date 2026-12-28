// The event model as data. One plain script sets window.EVENT_MODEL, so the board (an HTML file opened from disk, no
// server) and the harness read the same file. Field names are explained in the README, section "Layer 8".
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export function loadModel(file) {
  const window = {};
  new Function('window', readFileSync(file, 'utf8'))(window);
  if (!window.EVENT_MODEL) throw new Error(`${file} does not set window.EVENT_MODEL`);
  return window.EVENT_MODEL;
}

export const allSpecs = (model) => model.slices.flatMap((s) => (s.specs || []).map((spec) => ({ ...spec, slice: s.id })));
export const goldenSpecs = (model) => allSpecs(model).filter((s) => s.golden);

// A fingerprint is a hash of what a golden promise says. Pinned in a file, it makes a reworded promise fail the check
// until someone has looked at its case again: the test name alone would not notice that the promise moved.
export const fingerprint = (spec) => createHash('sha256').update([spec.given, spec.when, spec.then].join('\n')).digest('hex').slice(0, 12);
export const fingerprints = (model) => Object.fromEntries(goldenSpecs(model).map((s) => [s.id, fingerprint(s)]).sort(([a], [b]) => a.localeCompare(b)));
export const changedFingerprints = (pinned, current) =>
  [...new Set([...Object.keys(pinned), ...Object.keys(current)])].filter((id) => pinned[id] !== current[id]).sort();

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDecision = (d) => Boolean(d.what && d.by && DATE.test(d.on) && typeof d.done === 'boolean');

function checkSpec(spec, ctx) {
  const problems = [];
  if (!spec.given || !spec.when || !spec.then) problems.push(`${spec.id}: a promise needs given, when and then`);
  for (const o of spec.observedBy || []) {
    const ref = o.scenario || o.test;
    if (!ref) problems.push(`${spec.id}: observedBy needs a scenario or a test`);
    else if (!ctx.exists(o)) problems.push(`${spec.id}: ${ref} does not exist`);
  }
  return problems;
}

const badLanes = (s, ctx) => [...(s.actors || []), ...(s.events || [])].filter((x) => !ctx.lanes.has(x.lane)).map((x) => `${s.id}: lane ${x.lane} does not exist`);
const missingTools = (s, ctx) => (ctx.tools ? (s.built?.tools || []).filter((t) => !ctx.tools.has(t)) : []).map((t) => `${s.id}: tool ${t} does not exist`);

function checkSlice(s, ctx) {
  const problems = [...badLanes(s, ctx), ...missingTools(s, ctx)];
  if (!(s.chapter >= 0 && s.chapter < ctx.chapters)) problems.push(`${s.id}: chapter ${s.chapter} does not exist`);
  if (s.decision && !validDecision(s.decision)) problems.push(`${s.id}: a decision says what, by whom, on (YYYY-MM-DD) and done (true or false)`);
  return problems.concat((s.specs || []).flatMap((spec) => checkSpec(spec, ctx)));
}

const duplicates = (ids) => ids.filter((id, i) => ids.indexOf(id) !== i);

// exists(observedBy) says whether a cited scenario or test is there; tools, when given, is the set of real tool names.
/** @param {any} model @param {{ exists?: (observedBy: any) => boolean, tools?: Set<string> | null }} [options] */
export function checkModel(model, { exists = () => true, tools = null } = {}) {
  const ctx = { lanes: new Set(model.lanes.map((l) => l.id)), chapters: model.chapters.length, exists, tools };
  const events = model.slices.flatMap((s) => (s.events || []).map((e) => e.id));
  const produced = new Set(events);
  const problems = [
    ...duplicates(model.slices.map((s) => s.id)).map((id) => `duplicate slice id ${id}`),
    ...duplicates(events).map((id) => `duplicate event id ${id}`),
    ...duplicates(allSpecs(model).map((s) => s.id)).map((id) => `duplicate promise id ${id}`),
  ];
  for (const s of model.slices) {
    problems.push(...checkSlice(s, ctx));
    for (const r of s.reads || []) if (!produced.has(r)) problems.push(`${s.id}: reads ${r}, which no slice produces`);
  }
  return problems;
}

// Events no slice reads: a fact nobody looks at is one to drop, or a view that forgot it. `unread` on the event says why
// nobody does, when that is right.
export function unreadEvents(model) {
  const read = new Set(model.slices.flatMap((s) => s.reads || []));
  return model.slices.flatMap((s) => (s.events || []).filter((e) => !read.has(e.id) && !e.unread).map((e) => ({ slice: s.id, event: e.id })));
}
