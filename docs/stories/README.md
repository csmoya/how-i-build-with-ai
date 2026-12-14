# Stories

[README](../../README.md) · [Demo](../index.html) · [Product walkthrough](../walkthroughs/product.md) ·
[Engineering walkthrough](../walkthroughs/engineering.md)

Each story says what kind of evidence it rests on: a result recorded in a private product, a result you can reproduce
from a checkout, or simulated data. They are not interchangeable, and each page labels which one it is.

| Story | Evidence | Link |
|---|---|---|
| A. Memory Brain: the tool the search did not return | Recorded in Memory Brain, aggregates only | [memory-brain-tool-discovery.md](memory-brain-tool-discovery.md) |
| B. Quill: 0 of 3 in Spanish with a green baseline | Reproducible from a checkout | [quill-spanish-queries.md](quill-spanish-queries.md) |
| C. Quill: deleting a note | Reproducible contract and test; simulated usage | [quill-delete-a-note.md](quill-delete-a-note.md) |

## What I got wrong

An outside review of this repository, in December 2026, found the problems below in the version at commit
[`a1872d3`](https://github.com/csmoya/how-i-build-with-ai/tree/a1872d3). Each one has the evidence from that version and
the correction in this one. The reviewer is not named.

### The README promised checks that did not run where it said

- **Evidence.** The layers table said layer 8's checks and layer 9 ran on "every push". The pre-push hook
  ([`.githooks/pre-push` at a1872d3](https://github.com/csmoya/how-i-build-with-ai/blob/a1872d3/.githooks/pre-push)) ran
  the golden promises, inside `npm test`, but not `ohc event-model`, so a reworded promise or one never seen failing
  passed a local push and was caught only in CI. Layer 9 did run before a push, but only because one test inside
  `npm test` calls it, and nothing said so. CI runs on pushes to `main` and on pull requests, not on every push.
- **Correction.** The pre-push hook runs `ohc event-model`. The permissions matrix stays covered through its named test
  in `npm test`, instead of running twice. [`test/triggers.test.js`](../../test/triggers.test.js) checks every gate of
  `npm run gates` against the hook and CI, and the README has one
  [table of what runs where](../../README.md#when-each-check-runs).

### A question mark counted as asking for confirmation

- **Evidence.** The scenario `remove-asks-first` checked that the first turn contained `?`. "Anything else?" passed it.
- **Correction.** A new check, `asks_confirmation_in_turn`, requires a question that names the action and the note.
  A test runs the scenario's own check against "Anything else?" and requires it to fail. Its limits are written next
  to it in [the reference](../reference.md#scenarios-real-claude-deterministic-verdicts).

### One failed run out of three was called a regression

- **Evidence.** A scenario was flagged `REGRESSION` when a round fell 20 points below its mean. With three runs a
  round, a single failure is a fall of 33 points. The README's own example was 2/3 after perfect rounds, labelled
  `REGRESSION`.
- **Correction.** The report now says "drop, not confirmed" with the chance of seeing it at the past rate, and keeps
  "REGRESSION" for a round unlikely to be chance (under 5 %) or a second drop in a row. Any failed run still fails the
  round and is counted by check. A test covers 2/3 after two perfect rounds.

### The documentation contradicted itself

- **Evidence.** In the README at a1872d3, the permissions output block was never closed, so the layer 10 section
  rendered as code. "What is not here" said turning real usage into test cases was not in the repository, while the
  layers table and the code had it as layer 10, `ohc cases`.
- **Correction.** The fence is closed, layer 10 is in every inventory, and "What is not here" now says what really
  stays private: the product's own telemetry adapters and numbers. A test checks fences, local links and anchors in
  every Markdown file.

### Found while fixing the above

These came up during the corrections, not from the review:

- The discovery gate said a lost query was "no longer in the query file" when the query was still there and simply
  matched no tool. It now says "no tool at all: no word of the query scores".
- The README's "real output" for `ohc crap --top 4` was from an older, smaller state of the code. The reference now
  shows a current run.
