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

// The exam of a run: per case, its query and its expected results. It goes into the baseline so the gate can see when
// the exam got easier. A gate that compares only means stays green when someone deletes the hard queries from the
// golden set: recall rises and nothing is wrong with the search.
export const examOf = (cases) => Object.fromEntries(cases.map((c) => [c.id, { query: c.query, expected: c.expected.map(String).sort() }]));

const normalizedQuery = (query) => String(query ?? '').normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');

// Repeated cases: an id that appears twice, or the same query under another id. Every copy counts in the mean, so ten
// copies of an easy query raise recall without the search getting any better. Measuring is refused until they are gone.
export function repeatedCases(cases) {
  const problems = [];
  const ids = new Set();
  const firstWithQuery = new Map();
  for (const c of cases) {
    if (ids.has(c.id)) problems.push(`${c.id}: repeated id`);
    ids.add(c.id);
    const query = normalizedQuery(c.query);
    const first = firstWithQuery.get(query);
    if (first !== undefined && first !== c.id) problems.push(`${c.id}: same query as ${first}`);
    if (first === undefined) firstWithQuery.set(query, c.id);
  }
  return problems;
}

// What makes the exam easier than the baseline's: a case that is gone, a changed query, or an expected result removed.
// Adding cases or expected results, or reordering them, does not count.
export function easierExam(exam, baseExam) {
  const problems = [];
  for (const [id, before] of Object.entries(baseExam)) {
    const now = exam[id];
    if (!now) { problems.push(`${id}: the case is no longer in the golden set`); continue; }
    if (now.query !== before.query) problems.push(`${id}: the query changed ("${before.query}" -> "${now.query}")`);
    const gone = before.expected.filter((e) => !now.expected.includes(e));
    if (gone.length) problems.push(`${id}: no longer expects ${gone.map((e) => `"${e}"`).join(', ')}`);
  }
  return problems;
}

const numericEntries = (baseline) => Object.entries(baseline).filter(([key, before]) => typeof before === 'number' && !COUNTS.has(key));

// No metric may move the wrong way by more than `tolerance` (0.02 = 2 points), none may disappear from the run, and with
// `exam` the exam may not be easier than the baseline's. To change the exam on purpose, write the baseline again and the
// difference shows up in the diff of the baseline file.
export function gate(metrics, baseline, tolerance = 0.02, exam = null) {
  const tracked = numericEntries(baseline);
  const failures = [
    ...tracked.filter(([key]) => typeof metrics[key] !== 'number').map(([key]) => `${key}: missing from this run, the baseline has it`),
    ...tracked.filter(([key, before]) => typeof metrics[key] === 'number' && dropped(key, metrics[key], before, tolerance))
      .map(([key, before]) => `${key}: ${metrics[key]} against ${before} in the baseline`),
  ];
  if (exam) failures.push(...(baseline.exam ? easierExam(exam, baseline.exam) : ['the baseline does not hold the exam: write it again with --write-baseline']));
  return failures;
}
