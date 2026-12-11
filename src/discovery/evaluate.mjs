// Scoring a query set against a tool list, and the gate: no query the baseline found may be lost.
// A query line is {"q": "...", "expected": ["tool_name", ...], "lang": "en"}; any expected tool in the top 5 counts.
import { createToolSearch, isAlwaysLoaded } from './scorer.mjs';

export const TOP = 5;

// pos: 0 when an expected tool is always loaded (nothing to search), its 0-based rank in the top 5, or -1.
export function positionOf(query, top, alwaysLoaded) {
  if (query.expected.some((n) => alwaysLoaded.has(n))) return 0;
  return top.findIndex((n) => query.expected.includes(n));
}

export function measure(tools, queries, serverName) {
  const search = createToolSearch(tools, serverName);
  const alwaysLoaded = new Set(tools.filter(isAlwaysLoaded).map((t) => t.name));
  return queries.map((query) => {
    const top = search(query.q).slice(0, TOP).map((x) => x.name);
    return { ...query, pos: positionOf(query, top, alwaysLoaded), top };
  });
}

// Queries the baseline found that are not found now, including ones removed from the query file.
export function lostQueries(results, baselineQueries) {
  const found = new Set(results.filter((r) => r.pos >= 0).map((r) => r.q));
  return baselineQueries.filter((q) => !found.has(q));
}

export function hitRates(results) {
  const byLang = {};
  for (const r of results) {
    for (const key of [r.lang ?? 'all', 'total']) {
      const row = (byLang[key] ??= { n: 0, at1: 0, at5: 0 });
      row.n += 1;
      row.at1 += r.pos === 0 ? 1 : 0;
      row.at5 += r.pos >= 0 ? 1 : 0;
    }
  }
  return byLang;
}

export const marker = (r) => {
  if (r.pos < 0) return 'x';
  return r.pos === 0 ? 'v' : String(r.pos + 1);
};
