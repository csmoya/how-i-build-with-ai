# A. Memory Brain: the tool the search did not return

[All stories](README.md) · [README](../../README.md) · [Demo](../index.html)

![Memory Brain tool discovery: 47 of 50 to 50 of 50 on the working set, 46 of 62 to 53 of 62 on the separate set](../img/memory-brain-discovery.svg)

**What kind of evidence this is.** Recorded results from Memory Brain's internal record. They are aggregates only: the
queries, the tool descriptions and the code are private, so you cannot rerun them. What you can rerun is the same
kind of failure on Quill, in [story B](quill-spanish-queries.md) and in the [demo](../index.html).

## The problem

Memory Brain is an MCP server that gives AI assistants a memory of your work. In Claude Code the model sees only the
names of a server's tools until it searches for one, so a tool the search does not return does not exist for the
model.

Two cases from production:

- Asked to "save article to memory", the search returned five `save_*` tools and left out `feed_brain`, the tool that
  does it.
- Asked "which account connected", it left out `who_am_i`.

Neither tool was broken. Both were invisible at the moment they were needed.

## What changed

The search terms were refined and added to each tool's `_meta["anthropic/searchHint"]`, the field Claude Code's tool
search reads besides the name and the description.

## What was measured

Hits in the top 5 of tool search:

| Query set | Before | After |
|---|---|---|
| Working set | 47 of 50 | 50 of 50 |
| Separate set | 46 of 62 | 53 of 62 |

Nine queries in the separate set still fail.

A later record shows the other direction. When terms were removed, 2 queries were lost on the local evaluator and 3
on the real check with Claude Code.

## What the numbers do and do not say

- They say the search found the right tool more often, on two query sets, after the change.
- The working set reached 50 of 50. The separate set moved less and still misses nine. A perfect score on the set you
  work with is the easy one to get; a set kept apart says more about queries nobody has written yet.
- The local evaluator and the real check disagreed by one query when terms were removed. A local model of the search
  is useful because it runs in milliseconds, and it is still a model.
- They do not say anything about business results. Nothing here measures whether people saved more, stayed longer or
  paid. That would need a different measurement.

## Where this shows up in the repository

- [`src/discovery/scorer.mjs`](../../src/discovery/scorer.mjs) is the local model of Claude Code's tool search, and
  `ohc discovery --real` runs the real one. See
  [discovery in the reference](../reference.md#discovery-a-model-of-the-search-checked-against-the-real-one).
- The discovery gate fails when a single query that was found is lost, whatever the total does.
  [`tidier-tools.json`](../../example/harness/discovery/tidier-tools.json) reproduces that on Quill: two queries lost,
  the total unchanged, the gate red.
- What is still open on Quill, three Spanish queries that find nothing, is [story B](quill-spanish-queries.md).

## Next decision

The nine failing queries in the separate set are the work. Whether to keep adding terms to hints, or to rename tools
so the name carries the user's words, is open. This page does not claim a decision on it.
