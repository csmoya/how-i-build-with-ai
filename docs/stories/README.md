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

### Found later: the property tests ran on empty input

Not from the outside review. Found on 19 December 2026 by breaking Quill's search on purpose after adding two
properties, at commit [`b6f3581`](https://github.com/csmoya/how-i-build-with-ai/tree/b6f3581).

- **Evidence.** With the search changed to drop every note that matched only in its body, all the properties in
  [`properties.test.js` at b6f3581](https://github.com/csmoya/how-i-build-with-ai/blob/b6f3581/example/test/properties.test.js)
  stayed green, and so did the two new ones. The generator was a xorshift seeded with 1, 2, 3… up to 200, and its first
  value for those seeds is always under 0.02. The size of the corpus came from that first value, so the corpus had no
  notes in 200 runs out of 200. "Never more than the limit, no repeats, only notes from the corpus" had been checking an
  empty list since it was written.
- **Correction.** The seed is scrambled before use, and a test requires the first value to cover its whole range across
  the runs. The search is now also compared with a slow one written from the documented rule, and a second property
  requires every note that shares a word with the query to come back. Broken three ways on purpose (the body-only
  match dropped, ties in the wrong order, nothing returned), at least one property fails each time.

### Found later: two Quill processes on one file overwrote each other

Found on 19 December 2026 by writing down what the example did not cover, at commit
[`b6f3581`](https://github.com/csmoya/how-i-build-with-ai/tree/b6f3581).

- **Evidence.** [`server.mjs` at b6f3581](https://github.com/csmoya/how-i-build-with-ai/blob/b6f3581/example/src/server.mjs)
  read the state file once when the process started and wrote its whole memory after every call. The acceptance test
  "what one process writes, the next one reads" only ever ran one process after another. With two open at once, a new
  test got the same id, `n13`, for two different notes, lost the first one, and after twenty calls from each process the
  file had 20 new notes instead of 40.
- **Correction.** Every call is now a transaction in [`store.mjs`](../../example/src/store.mjs): lock, read, apply,
  write to a temporary file, rename, unlock. The design was first tried in every order of steps in
  [`save-protocol.mjs`](../../example/design/save-protocol.mjs), which also showed that taking over the lock of a process
  that is slow, not dead, loses its write; the store refuses a write whose lock is no longer its own and runs the call
  again. [`two-processes.test.js`](../../example/test/two-processes.test.js) holds the real server to it.
- **Still open.** The check of the lock and the rename are two steps in the code and one in the model. A process
  stopped exactly between them for longer than two seconds could still overwrite. No test here produces that.

