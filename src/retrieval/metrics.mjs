// Retrieval metrics as pure functions, and the gate against a baseline.
//
// Hit rate is not recall. hit@k ("at least one expected result in the top k") equals recall@k when each query expects
// exactly one result. As soon as a query has several relevant results, the hit rate hides how many are left out: a
// search can score a 67 % hit rate while bringing back one relevant result in four.
//
//   hit_5             share of queries with at least one expected result in the top 5
//   recall_5          mean, per query, of the share of expected results in the top 5
//   recall_10         the same in the top 10
//   mrr               mean of 1/rank of the first expected result (0 if none in the top 10)
//   p_1               share of queries whose first result is expected
//   zero_result_rate  share of queries with no results at all (lower is better)
//   multi_*           hit_5 and recall_5 over the queries with more than one expected result, where they diverge

const round4 = (x) => Number(x.toFixed(4));

export function caseMetrics(expected, got, same = (a, b) => a === b) {
  const foundIn = (k) => expected.filter((e) => got.slice(0, k).some((g) => same(e, g))).length;
  const share = (k) => (expected.length ? foundIn(k) / expected.length : 0);
  const rank = got.slice(0, 10).findIndex((g) => expected.some((e) => same(e, g)));
  return { rank, hit5: foundIn(5) > 0, recall5: share(5), recall10: share(10), rr: rank >= 0 ? 1 / (rank + 1) : 0, p1: rank === 0, zero: got.length === 0 };
}

const meanOf = (rows, f) => (rows.length ? round4(rows.reduce((acc, r) => acc + f(r), 0) / rows.length) : 0);
const asNumber = (flag) => (flag ? 1 : 0);

export function aggregate(rows) {
  const multi = rows.filter((r) => r.expected > 1);
  const multiPart = multi.length ? { multi_hit_5: meanOf(multi, (r) => asNumber(r.hit5)), multi_recall_5: meanOf(multi, (r) => r.recall5) } : {};
  return {
    hit_5: meanOf(rows, (r) => asNumber(r.hit5)), recall_5: meanOf(rows, (r) => r.recall5), recall_10: meanOf(rows, (r) => r.recall10),
    mrr: meanOf(rows, (r) => r.rr), p_1: meanOf(rows, (r) => asNumber(r.p1)), zero_result_rate: meanOf(rows, (r) => asNumber(r.zero)),
    cases: rows.length, multi_cases: multi.length, ...multiPart,
  };
}

const LOWER_IS_BETTER = new Set(['zero_result_rate']);
const COUNTS = new Set(['cases', 'multi_cases']);

const dropped = (key, now, before, tolerance) => (LOWER_IS_BETTER.has(key) ? now > before + tolerance : now < before - tolerance);

// No metric may move the wrong way by more than `tolerance` (0.02 = 2 points).
export function gate(metrics, baseline, tolerance = 0.02) {
  return Object.entries(baseline)
    .filter(([key, before]) => typeof before === 'number' && typeof metrics[key] === 'number' && !COUNTS.has(key))
    .filter(([key, before]) => dropped(key, metrics[key], before, tolerance))
    .map(([key, before]) => `${key}: ${metrics[key]} against ${before} in the baseline`);
}
