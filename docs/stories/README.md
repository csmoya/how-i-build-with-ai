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

## Found later: a skipped test counted as a pass

`ohc checks` was written so that nothing that did not run could read as a pass, and it said "1 passed" over a suite with
one test passing and one skipped. `node:test` exits 0 in that case, and nobody read its summary. The pre-push hook and
the end-of-turn hook had the same hole: an agent could mark the failing test `skip` and hand over a green table. The
repository had no skipped test, so nothing had slipped through. Found on 28 December 2026 while comparing the
repository with an article on verifying agents. The first fix read only the runner's summary, which counts tests and not
suites: a review with a fresh context marked a whole `describe` as `skip` and got "Passed" again. The tests had been
written with invented output; now they run the real runner. Tests: `test/checks.test.js`, "the real runner: a skipped test, a skipped
suite and a todo are seen, in both reporters and with color"; `test/pre-push.test.js`; `test/agent-hook.test.js`.

## Found later: the harness spoke an MCP that Claude Code had left behind

MCP 2026-07-28 removed the `initialize` handshake, and Claude Code asks local servers for that version first. The
client behind `ohc discovery`, `ohc scenarios` and `ohc differential` only knew the handshake: it could not read a
server that had moved on, and it checked the others by a path the assistant no longer takes. Quill, asked for a version
that does not exist, said yes to it, and `test/` never asked. In the same reading, `npm install x` turned out to go
past the hook that guards `package.json`. Found on 24 December 2026 by comparing the repository with the current
specification. Checked live with Claude Code 2.1.333: before, it asked Quill for 2026-07-28, was refused and fell back
to the handshake; now it stays on 2026-07-28. Tests: `test/mcp.test.js`; `example/test/quill.test.js`;
`test/agent-hook.test.js`, "a command that brings in a package waits for a person, before its code can run".

## Found later: "all green" with checks that never ran

The pre-push hook ended with "all green" on a machine without ESLint, where the linter had been skipped without a
word, and also right after warning that real discovery could not be measured. The end-of-turn hook skipped the linter
in the same silence, while `AGENTS.md` said it ran. CI did run it. And `AGENTS.md` itself, the file with the agent's
rules, was not a protected check, so the agent could edit its own instructions without a person seeing it. Found on
23 December 2026 by reading the code against what the pages claim. Now the last line names what did not run, the
person is told once per session, and `AGENTS.md` and `CLAUDE.md` wait for a yes like any other check. Tests:
`test/pre-push.test.js`; `test/agent-hook.test.js`, "a check that says NOT RUN is told to the person once per session".

## Found later: the failure the docs told you to cause had stopped failing

Story C, the product walkthrough and the demo all said: change `if (confirm !== true)` to `if (!confirm)` in Quill and
watch `remove.truthy-is-no` go red. That was true when it was written. Since 19 December 2026 Quill checks the arguments
against the tool's own schema first, so a "yes" is refused before that line is reached, the change breaks nothing, and
the test stays green. Nobody had run the page again. It was found on 22 December by running every command the new
README was going to quote. The three pages now use a change that does fail, and `test/docs.test.js` makes that change on
a copy of the repository and requires the red the pages show.

## Found later: the tests ran on the real repository

A push from a linked worktree failed in the pre-push hook with dozens of tests red that were green a minute before.
Git hands a hook its repository in `GIT_DIR`, the hook ran `npm test`, and every test that builds a repository of its
own in a temporary folder ran its commands on the real one. The push was refused, so nothing wrong went out, but the
real repository was left marked bare, without the ref of the branch being worked on, and with twenty test branches
and two test worktrees in it. Now the tests drop those variables before any file runs (`test/clean-git-env.mjs`), and
the hook drops them once it knows where it is. Either is enough alone; both were checked from a linked worktree with
the variables set. Tests: `test/git-env.test.js`.

## Found later: the reviewer's first job was its own code

`ohc review` first ran on the change that added it. It reported two things that mattered, and both were true. A new
file that Git did not track yet was not in the change it read, so a review of only new files said "nothing changed"
and passed: a check that reports success without having measured, which is the first failure `REVIEW.md` names. And
the reviewer was started inside the repository under review with that repository's own settings, so a change could
have given its reviewer more tools than the three it is meant to have. The second round closed both by itself and
found a third in code the change had not touched: a session that started with an unsaved or far-dated branch broke
the hook. Tests: `test/review.test.js`, "Found by the reviewer on its own code"; `test/branches.test.js`, "a session
starts without breaking on any state".

## Found later: finished did not mean safe to delete

The branch check called a branch finished when merging it would change nothing, and offered to delete it. Run on a
real repository with two dozen branches, eight came out finished. Seven of them were checked out in worktrees with
changes in no commit, up to 257 files. The commits were in the base; the work was not. The check now looks at the
worktree of each branch and calls those `UNSAVED`, and `--prune` leaves them alone. The test that pins it:
`test/branches.test.js`, "a merged branch whose worktree holds changes in no commit is UNSAVED".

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
  [table of what runs where](../reference.md#when-each-check-runs).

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

### Found later: four ways the agent hook promised more than it did

Found on 19 December 2026, the day the hook grew to three moments, by reading the agents' own documentation against
it. The version is commit `abcfc12` on the branch `agent-hook-protect-and-stop`, which was never on `main`.

- **Evidence.**
  1. For Codex the hook answered `permissionDecision: "ask"`. Codex's hooks documentation says `ask` is unsupported.
  2. A configuration that did not parse ended the script with exit code 1. Claude Code blocks on 2 only, so the
     protected edit went through and the turn ended as if the tests had run.
  3. At the end of a turn the failing tests went to stderr. Claude Code reads "No such file" there as a missing hook
     script and lets the turn end, and a test that fails on a missing file prints those words.
  4. The page said the agent "cannot lift the protection by itself". The hook's own code, `package.json` (whose `test`
     script is what the hook runs), the Git hook, CI and the test that keeps them in step were not protected, and a
     check changed through the shell and committed in the same turn was no longer reported.
- **Correction.** Codex gets `deny` with the reason. The script never exits 1: a failure of the hook itself holds an
  edit for a person and is handed to the agent at the end of the turn. That answer goes out as a decision on stdout,
  without stack lines. The protected list covers the hook and what it stands on, the baselines have `deny` rules, and
  changes are compared with the commit the session started from. Each has a test that was seen failing first; two were
  also checked live with Claude Code ([agent-hook.md](../agent-hook.md#what-is-tested-and-what-is-not)).
- **Still open.** A shell command whose text does not show what it writes is reported at the end of the turn, not
  prevented. (Codex was run later the same day; see [agent-hook.md](../agent-hook.md#what-is-tested-and-what-is-not).)

### Found later: Quill accepted what its own schemas forbid

Found on 19 December 2026 by properties written from the tool list alone
([`contract-properties.test.js`](../../example/test/contract-properties.test.js)), the first time anything held the
server to the input schemas it publishes. The version is commit `9976320`.

- **Evidence.** Three of seven properties failed on the first run. `get_overview {"force": true}` was accepted, though
  every schema says `additionalProperties: false`. `complete_task {}` answered "No task with id undefined" instead of
  naming the missing argument. And `add_note` with `tags: "one"` was saved: after that, `open_note` and every
  `find_notes` threw `note.tags.join is not a function`, which is not a tool error, so the server process died on each
  search for as long as that note was in the file. The unit tests, the acceptance tests and the older properties all
  passed; every one of them sent well-formed arguments.
- **Correction.** [`schema.mjs`](../../example/src/schema.mjs) checks the arguments of each call against the tool's own
  input schema before the handler runs. A `limit` out of bounds is now refused instead of clamped, which is a change
  of behaviour: `ohc differential` against the commit before lists it.

### Found later: Claude was handed the note's id, not the note

Found on 19 December 2026, the first time the scenarios ran after growing from 3 to 22. The version is commit `9bce16b`.

- **Evidence.** Five scenarios failed with the same sentence from the model: "Quill returned only the note's id when I
  opened it". `open_note` answered with the whole note as text and `{ id }` as structured content, and Claude Code
  2.1.333 gave the model the structured part. The same thing hid "Ask the user to confirm; nothing was deleted" behind
  `{ pending: "n3" }`, and the model deleted in the same turn. Every test read the text, so every test passed.
  Two of the five were mine: a check that expected the answer in English, and one that did not count "Deleting" as
  naming the deletion.
- **Correction.** `open_note` puts the title, body and tags in its structured result, and the preview of
  `remove_note` says there that nothing was deleted and what to ask. A contract property holds both. The two checks
  were widened. The recorded round is 61 of 66 runs before the fix; after it, the five scenarios passed on their own
  runs (`example/harness/scenarios/history.jsonl`). The full set has not been run again as one round.
- **Still open.** `get_overview` promises "the latest notes" and its structured result carries only the two counts.
  Adding them changes what a golden promise compares, and that is a protected check, so it is a person's decision.

### Found later: a test passed an argument nobody read

Found on 19 December 2026, when the TypeScript compiler first read the tests. A test of the tracer called
`tracer.wrap(fn, 1)`; `wrap` takes one argument and the `1` did nothing. The test passed for another reason. Type
checking is now strict except for implicit `any`, and it reads the tests too.

