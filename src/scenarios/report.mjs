// The round report: per scenario, how many runs passed every check, the historical mean, and which checks failed
// how many times. Markdown, so it can be pasted into a pull request as it is.
import { pastRates, trend } from './history.mjs';

export function groupByScenario(runs) {
  const by = new Map();
  for (const r of runs) by.set(r.scenario, [...(by.get(r.scenario) ?? []), r]);
  return by;
}

export function failureCounts(runs) {
  const counts = {};
  const bump = (key) => { counts[key] = (counts[key] ?? 0) + 1; };
  for (const r of runs) {
    for (const c of r.checks.filter((x) => !x.ok)) bump(c.check);
    for (const e of r.errors) bump(`error: ${e.slice(0, 60)}`);
  }
  return counts;
}

function historyCell(t) {
  if (t.mean === null) return '-';
  return `${Math.round(t.mean * 100)} % (${t.rounds} rounds)${t.regression ? ' REGRESSION' : ''}`;
}

export function scenarioRow(name, runs, previous, drop) {
  const ok = runs.filter((r) => r.passed).length;
  const t = trend(previous, ok / runs.length, drop);
  const fails = Object.entries(failureCounts(runs)).map(([k, v]) => `${k} (${v})`).join('; ') || '-';
  return { line: `| ${name} | ${ok}/${runs.length} | ${historyCell(t)} | ${fails} |`, regression: t.regression };
}

export function buildReport(runs, { history, model, drop, outDir, at }) {
  const past = pastRates(history, model);
  const rows = [...groupByScenario(runs)].sort(([a], [b]) => a.localeCompare(b)).map(([name, rs]) => scenarioRow(name, rs, past[name], drop));
  const passed = runs.filter((r) => r.passed).length;
  const cost = runs.reduce((a, r) => a + r.cost, 0);
  const text = [`# Scenario QA · ${at} · ${model}`, '', '| scenario | runs OK | historical mean | failing checks (times) |', '|---|---|---|---|',
    ...rows.map((r) => r.line), '', `Total: ${passed}/${runs.length} runs passed every check · cost $${cost.toFixed(2)} · details in ${outDir}`].join('\n');
  return { text, allPassed: passed === runs.length, regressions: rows.filter((r) => r.regression).length };
}
