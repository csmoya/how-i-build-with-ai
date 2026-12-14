// One line per scenario per round in history.jsonl. A model is a flaky test: one round says little, the series says
// whether a change made a scenario worse.
//
// Two different things come out of a round, and the report keeps them apart:
//   - a drop: the round falls more than `drop` (20 points by default) below the scenario's historical mean, once there
//     are at least two earlier rounds with the same model. With three runs a round, one failed run is a drop of 33
//     points, so a drop alone is a sample too small to call.
//   - a confirmed regression: a drop that is unlikely to be bad luck. Either a round this bad would happen less than
//     5 % of the time if the scenario were as good as its history (binomial, with the past rate smoothed so a perfect
//     history is not read as certainty), or the previous round dropped too.
// Neither changes the exit code: any failed run fails the round, so a single failure is never hidden.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

export const MIN_ROUNDS = 2;
export const SIGNIFICANCE = 0.05;

export function readHistory(path) {
  return existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
}

// Each scenario's past rounds with this model, oldest first: { rate, runs, ok } (runs and ok are null on old lines).
export function pastRounds(history, model) {
  const byScenario = {};
  for (const h of history.filter((x) => x.model === model)) {
    (byScenario[h.scenario] ??= []).push({ rate: h.rate, runs: h.runs ?? null, ok: h.ok ?? null });
  }
  return byScenario;
}

export function pastRates(history, model) {
  return Object.fromEntries(Object.entries(pastRounds(history, model)).map(([name, rounds]) => [name, rounds.map((r) => r.rate)]));
}

const asRound = (x) => (typeof x === 'number' ? { rate: x, runs: null, ok: null } : x);
const meanRate = (rounds) => rounds.reduce((a, r) => a + r.rate, 0) / rounds.length;

function choose(n, k) {
  let c = 1;
  for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i;
  return c;
}

// P(X <= ok) for X ~ Binomial(runs, p): how often a round this bad or worse happens at success rate p.
export function binomialAtMost(ok, runs, p) {
  let sum = 0;
  for (let k = 0; k <= ok; k++) sum += choose(runs, k) * p ** k * (1 - p) ** (runs - k);
  return Math.min(1, sum);
}

// The chance of a round this bad if the scenario were as good as its history, or null when run counts are missing.
// The past rate is (ok + 1) / (runs + 2), so two perfect rounds of three read as 7/8, not as a certainty.
export function chanceOfRound(previous, current) {
  if (current.runs === null || previous.some((r) => r.runs === null)) return null;
  const ok = previous.reduce((a, r) => a + r.ok, 0);
  const runs = previous.reduce((a, r) => a + r.runs, 0);
  return binomialAtMost(current.ok, current.runs, (ok + 1) / (runs + 2));
}

const droppedFrom = (before, round, drop) => before.length >= MIN_ROUNDS && round.rate < meanRate(before) - drop;

// previous: the scenario's past rounds, oldest first, as { rate, runs, ok } or plain rates; current likewise.
export function trend(previous, current, drop) {
  if (!previous?.length) return { mean: null, rounds: 0, dropped: false, regression: false, chance: null };
  const past = previous.map(asRound);
  const now = asRound(current);
  const dropped = droppedFrom(past, now, drop);
  const chance = dropped ? chanceOfRound(past, now) : null;
  const twice = dropped && droppedFrom(past.slice(0, -1), past.at(-1), drop);
  return { mean: meanRate(past), rounds: past.length, dropped, regression: twice || (chance !== null && chance < SIGNIFICANCE), chance, twice };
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
