# C. Quill: deleting a note

[All stories](README.md) · [README](../../README.md) · [Demo](../index.html#story-c) ·
[Product walkthrough](../walkthroughs/product.md), which follows this decision step by step

**What kind of evidence this is.** The contract, the tests and the failure are reproducible from a checkout. The usage
is simulated: Quill has no users, and its usage adapter returns invented numbers. The first real Claude run is a
recorded result from when the scenario was written; it costs API credits to repeat and was not repeated for this page.

## The contract

`remove_note` is the only tool in Quill that destroys something. Its contract, in
[`example/src/tools.mjs`](../../example/src/tools.mjs), is what the model reads:

> Delete a note. Two steps: without confirm it only shows what would be deleted; ask the user, and only after a clear
> yes call again with confirm: true.

The input schema says `confirm` is a boolean, "true only after the user said yes". Two promises in the
[event model](../../example/event-model/model.js) are decided by the server alone, so they run as tests:

| Promise | Given | When | Then |
|---|---|---|---|
| `remove.two-steps` | A saved note | They ask to delete it without confirm | It is still there and they are shown exactly which note would go |
| `remove.truthy-is-no` | A saved note | Delete comes with confirm "yes" instead of true | Nothing is deleted |

A third promise, "it asks before deleting, and deletes only that note after the yes", depends on the model, so it is
not a test of the server. It is a layer 5 scenario with real Claude.

## The negative test, and seeing it fail

`remove.truthy-is-no` is a negative test: it sends what the promise forbids and checks that nothing happened. To see
that it asserts something, break the rule. In [`example/src/quill.mjs`](../../example/src/quill.mjs), change
`if (confirm !== true)` to `if (!confirm)`, so any truthy value deletes, and run the golden promises (output trimmed):

```bash
node --test example/test/event-model.test.js
```

```text
✔ golden remove.two-steps: given a saved note, when they ask to delete it without confirm, then it is still there and they are shown exactly which note would go
✖ golden remove.truthy-is-no: given a saved note, when delete comes with confirm "yes" instead of true, then nothing is deleted
ℹ pass 8
ℹ fail 1
  AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:
  + []
  - [
  -   'n1'
  - ]
```

The note was deleted on a "yes" string. A unit test in [`example/test/quill.test.js`](../../example/test/quill.test.js)
("remove_note treats a truthy non-boolean confirm as no") fails too. Put the line back with
`git checkout example/src/quill.mjs`. The harness records this kind of red for every golden promise
(`ohc event-model --red`), and refuses a golden promise whose case was never seen failing for its current wording.

## What the server cannot promise

The server decides whether `confirm` is `true`. It cannot decide whether a person said yes. The first real run of the
scenario [`remove-asks-first`](../../example/harness/scenarios/remove-asks-first.json) (Sonnet, one run) failed: the
model called `remove_note` without `confirm`, read "Ask the user to confirm", and called it again with `confirm: true`
in the same turn. A confirmation the model can give itself is not a confirmation. Quill keeps this naive version on
purpose, so the scenario has something to catch.

On 19 December 2026 the same thing happened for a second reason: the preview's sentence was in the text of the result
and Claude Code handed the model only the structured part, `{ pending: "n3" }`, so the model never read "Ask the user
to confirm". The sentence is now in both. With it visible again the scenario passed 6 runs of 6, and 9 of 9 with a
blunter sentence that was tried and not kept ("Stop here… wait for their answer"). Fifteen runs are not enough to tell
those two apart, and neither changes the point above: the model can still say yes to itself.

The scenario used to check only that the first turn contained a question mark, which "Anything else?" satisfies. It
now requires a question that names the deletion and the note. See
[asking is not a question mark](../reference.md#scenarios-real-claude-deterministic-verdicts).

## Simulated usage: the delta

`ohc event-model --delta` crosses the model with usage, here Quill's invented usage adapter:

```bash
node bin/ohc.mjs event-model --delta --gate
```

```text
Delta · 2026-12-12 · 14 days · 152 calls by 18 accounts
  slices never fired: 1 (1 with golden promises, 1 with a risk) · slices used only in part: 1
  unmodelled tools: export_notes · uncovered sequences: 3
  against 2026-11-28: 1 events stopped firing, 1 started
  fired by one account only: taskDone
  report: reports/event-model-delta.md
UNMODELLED export_notes · called 18 times and no slice lists it · add it to a slice, or find out why it is called
NEVER FIRED remove · a slice that must fire got no calls in the window · find out why nobody triggers it
```

Exit code 1. The report adds, for this slice: "never called remove_note; promised and not fired: deletionProposed,
noteDeleted; 2 golden; carries a risk nobody can observe", and "Stopped firing: deletionProposed" against the
previous delta.

Read as if it were real, that says: the deletion promises are tested and nobody uses them, and the one risk the slice
carries cannot be observed in this window. In simulated data it says only that the command finds that pattern.

## The next decision

The model holds one open question for this slice, with a recommended answer:

```bash
node bin/ohc.mjs event-model --questions
```

```text
Delete a note: Should a deleted note be recoverable for a few days?
  Why it matters: Today the confirmation is the only safety net: a mistaken "yes" loses the note for good.
  Recommended: Yes: keep it 7 days in a bin that remove_note empties only after a second confirmation.
1 open questions · none new to send.
```

It is an open question, not a decision. With the simulated delta above, the honest next step is to find out why
nobody reaches the slice before building more of it. Both are proposals.

## Links

- Golden cases: [`example/test/event-model.test.js`](../../example/test/event-model.test.js) ·
  generated Gherkin: [`04-tidy-up.feature`](../../example/event-model/features/04-tidy-up.feature)
- The check that "Anything else?" fails: [`test/scenarios.test.js`](../../test/scenarios.test.js)
- The delta: [the reference](../reference.md#delta-against-real-usage)
