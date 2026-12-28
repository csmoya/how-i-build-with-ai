// The board's logic, with no DOM: what the three views show, computed from the model (model.js) and the readings
// (readings.js, written by `ohc event-model --read-usage`). A classic script so index.html works opened from disk; the
// tests load the same file in Node (test/board.test.js).
/* global window */
(function () {
  const pct = (n, of) => (of ? Math.round((100 * n) / of) : 0);
  const BAND_HOURS = { night: '0-6', morning: '6-12', midday: '12-15', afternoon: '15-20', evening: '20-24' };

  // ── dashboards: one reading, as card values ──
  const outcomeCard = (r) => ({ value: r.outcome.value, of: r.outcome.of, pct: pct(r.outcome.value, r.outcome.of), windowDays: r.windowDays });

  // accounts → signed in → saved something. `stuck` counts the ones that never signed in and the ones that signed in and saved nothing.
  function activationCard(r) {
    const s = r.stuck, entered = s.accounts - s.neverEntered, saved = entered - s.enteredSavedNothing;
    return { accounts: s.accounts, entered, saved, enteredPct: pct(entered, s.accounts), savedPct: pct(saved, s.accounts) };
  }

  // Who signed in and saved nothing, split by the step where they stopped.
  function firstNoteCard(r) {
    const s = r.stuck;
    return { stopped: s.enteredSavedNothing, of: s.accounts - s.neverEntered,
      steps: s.steps.map((x) => ({ step: x.step, n: x.n, pct: pct(x.n, s.enteredSavedNothing), last: x.last || [] })) };
  }

  const frequencyCard = (r) => ({ accounts: r.moments.accounts, visits: r.moments.visits, medianDays: r.moments.activeDays, windowDays: r.windowDays,
    visitsPerAccount: r.moments.accounts ? Math.round((10 * r.moments.visits) / r.moments.accounts) / 10 : 0 });

  function timeCard(r) {
    const m = r.moments, rows = Object.entries(m.bands).map(([band, n]) => ({ band, hours: BAND_HOURS[band] || '', n }));
    const top = rows.reduce((a, b) => (b.n > a.n ? b : a), { n: 0 });
    return { rows, max: Math.max(...rows.map((x) => x.n), 1), busiest: top.n ? top.band : null, weekdays: m.weekdays, weekends: m.weekends, timeZone: m.timeZone };
  }

  // The tree opportunity a reader informs: the first opportunity of the model whose `reads` names it.
  const opportunityFor = (model, reader) => (model.ost?.opportunities || []).find((o) => o.reads === reader) || null;

  // The cards of the dashboard view, each with the opportunity it informs.
  function dashboard(model, readings) {
    const r = (readings || []).at(-1);
    if (!r) return null;
    const cards = [['activation', activationCard(r), 'stuck'], ['firstNote', firstNoteCard(r), 'stuck'], ['frequency', frequencyCard(r), 'moments'], ['time', timeCard(r), 'moments']];
    return { on: r.on, source: r.source, windowDays: r.windowDays, outcome: outcomeCard(r),
      cards: cards.map(([id, data, reader]) => ({ id, data, opportunity: opportunityFor(model, reader)?.id || null })) };
  }

  // ── tree: the dated usage numbers an opportunity carries ──
  function usageEvidence(o, r) {
    if (!o.reads || !r) return [];
    const src = r.source || 'usage reading';
    if (o.reads === 'stuck') {
      const a = activationCard(r), f = firstNoteCard(r);
      return [{ text: `${f.stopped} of ${f.of} accounts that signed in saved nothing (${pct(f.stopped, f.of)} %)`, source: src, on: r.on },
        { text: `${a.saved} of ${a.accounts} accounts saved something (${a.savedPct} %)`, source: src, on: r.on }];
    }
    if (o.reads === 'moments') {
      const f = frequencyCard(r), t = timeCard(r);
      return [{ text: `${f.accounts} accounts opened it ${f.visits} times in ${f.windowDays} days; median ${f.medianDays} days with use`, source: src, on: r.on },
        ...(t.busiest ? [{ text: `most accounts come back in the ${t.busiest}`, source: src, on: r.on }] : [])];
    }
    return [];
  }

  const ideaState = (i) => {
    if (i.result) {
      const { verdict, value, why } = i.result;
      if (verdict === 'unknown') return { cls: 'prop', text: `unknown · ${why || 'no reason given'}` };
      const said = `${value}${why ? ` · ${why}` : ''}`;
      return verdict === 'moved' ? { cls: 'moved', text: `moved · ${said}` } : { cls: 'none', text: `moved nothing · ${said}` };
    }
    if (i.status === 'in' || i.status === 'done') return { cls: 'plan', text: i.status === 'done' ? 'shipped, not read yet' : 'in the plan' };
    return { cls: 'prop', text: i.status };
  };

  // The tree as data: the outcome on top, each opportunity with its evidence (the ones written down, then the dated
  // usage numbers) and its ideas, or none.
  function tree(model, readings) {
    const ost = model.ost, r = (readings || []).at(-1);
    if (!ost) return null;
    const outcome = { ...ost.outcome, now: r ? `${r.outcome.value} of ${r.outcome.of}` : null, nowOn: r ? r.on : null };
    const opportunities = ost.opportunities.map((o) => ({ ...o, evidence: [...(o.evidence || []), ...usageEvidence(o, r)],
      ideas: (ost.ideas || []).filter((i) => i.opportunity === o.id).map((i) => ({ ...i, state: ideaState(i), slices: slicesOfIdea(model, i.id) })) }));
    return { outcome, opportunities };
  }

  // ── event model ──
  const proven = (sp) => !!(sp.golden || (sp.observedBy && sp.observedBy.length));
  const sliceCounts = (s) => { const sp = s.specs || []; return { promises: sp.length, golden: sp.filter((x) => x.golden).length, withoutProof: sp.filter((x) => !proven(x)).length }; };
  const sliceLine = (s) => { const c = sliceCounts(s); return `${c.promises} ${c.promises === 1 ? 'promise' : 'promises'} · ${c.withoutProof} without proof`; };
  const pendingDecision = (s) => !!(s.decision && !s.decision.done);

  function summary(model) {
    const c = model.slices.map(sliceCounts);
    const sum = (k) => c.reduce((n, x) => n + x[k], 0);
    const t = { slices: model.slices.length, promises: sum('promises'), golden: sum('golden'), withoutProof: sum('withoutProof') };
    return { ...t, text: `${t.promises} promises · ${t.golden} golden · ${t.withoutProof} without proof` };
  }

  const SLICE_FILTERS = {
    all: ['All slices', () => true],
    risks: ['With a risk', (s) => !!s.risk],
    questions: ['With an open question', (s) => !!s.question],
    decided: ['Decided, not built', pendingDecision],
    unproven: ['With promises without proof', (s) => sliceCounts(s).withoutProof > 0],
    empty: ['Without promises', (s) => !(s.specs || []).length],
  };

  // Everything a slice says, lower-cased, for the search box.
  function haystack(model, s) {
    const names = [s.title, s.description, s.command?.name, s.view?.name, s.automation?.name, model.chapters[s.chapter], s.risk, s.question?.ask || s.question,
      ...(s.actors || []).map((a) => a.name), ...(s.events || []).flatMap((e) => [e.name, e.if]),
      ...(s.specs || []).flatMap((x) => [x.given, x.when, x.then, x.id]), ...Object.values(s.built || {}).flat()];
    return names.filter((x) => typeof x === 'string').join(' ').toLowerCase();
  }

  // A slice matches when every word of the query is in it, in any order.
  const matches = (model, s, query) => String(query || '').toLowerCase().split(/\s+/).filter(Boolean).every((w) => haystack(model, s).includes(w));

  // The slices to show: the indexes that pass the chapter, the slice filter and the search, all at once.
  function visibleSlices(model, { chapter = 'all', filter = 'all', query = '' } = {}) {
    const test = (SLICE_FILTERS[filter] || SLICE_FILTERS.all)[1];
    return model.slices.map((s, i) => [s, i]).filter(([s]) => (chapter === 'all' || s.chapter === Number(chapter)) && test(s) && matches(model, s, query)).map(([, i]) => i);
  }

  const slicesOfIdea = (model, id) => model.slices.map((s, i) => [s, i]).filter(([s]) => (s.for || []).includes(id)).map(([, i]) => i);

  const api = { pct, outcomeCard, activationCard, firstNoteCard, frequencyCard, timeCard, opportunityFor, dashboard, usageEvidence, ideaState, tree,
    proven, sliceCounts, sliceLine, pendingDecision, summary, SLICE_FILTERS, matches, visibleSlices, slicesOfIdea };
  (typeof window !== 'undefined' ? window : globalThis).BoardLogic = api;
})();
