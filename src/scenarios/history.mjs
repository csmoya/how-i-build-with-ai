// One line per scenario per round in history.jsonl. A model is a flaky test: one round says little, the series says
// whether a change made a scenario worse. A scenario is flagged when a round falls more than `drop` (20 points by
// default) below its historical mean, once there are at least two earlier rounds with the same model.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

export const MIN_ROUNDS = 2;

export function readHistory(path) {
  return existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
}

export function pastRates(history, model) {
  const byScenario = {};
  for (const h of history.filter((x) => x.model === model)) (byScenario[h.scenario] ??= []).push(h.rate);
  return byScenario;
}

export function trend(previous, rate, drop) {
  if (!previous?.length) return { mean: null, rounds: 0, regression: false };
  const mean = previous.reduce((a, b) => a + b, 0) / previous.length;
  return { mean, rounds: previous.length, regression: previous.length >= MIN_ROUNDS && rate < mean - drop };
}

export function historyLines(byScenario, { at, commit, model }) {
  return [...byScenario].sort(([a], [b]) => a.localeCompare(b)).map(([scenario, runs]) => {
    const ok = runs.filter((r) => r.passed).length;
    return { at, commit, model, scenario, runs: runs.length, ok, rate: Number((ok / runs.length).toFixed(3)) };
  });
}

export function appendHistory(path, lines) {
  for (const line of lines) appendFileSync(path, `${JSON.stringify(line)}\n`);
}
