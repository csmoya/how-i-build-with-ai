# Product walkthrough: one decision, from intention to the next decision

[README](../../README.md) · [Engineering walkthrough](engineering.md) · [Stories](../stories/README.md) ·
[Demo](../index.html)

One decision on Quill, the invented notes server in this repository: how a note gets deleted. Each step has the
problem and the decision it supports and, where a command applies, the command and its real output.

**Prepared checkout.** Node 22 or later, then:

```bash
git clone https://github.com/csmoya/how-i-build-with-ai && cd how-i-build-with-ai
npm install
```

Nothing below needs an API key or calls a model.

**Two kinds of step.** Steps 1 to 5 are design: written before the code, to decide what the agent builds. Steps 6 to 8
are inspection: run after the code exists, to check it and to decide again. One caveat holds throughout: Quill's
promises were written together with its code and adopted afterwards (they are tagged `@adopted`). The harness enforces
the order for new promises, and step 5 shows that enforcement on a throwaway model. It does not show that Quill itself
was built in that order.

Quill's usage numbers are invented. Read them as the shape of the evidence, not as findings.

## 1. Intention

**Problem.** People delete notes through their AI assistant. A wrong deletion loses something they wrote.

```bash
node bin/ohc.mjs event-model --ost
```

```text
  [FEAR] I am afraid of deleting the wrong note
    FEAR-1    done      Delete in two steps, after a clear yes
              passes · 43 weekly users · moved (0 a month) · slices remove
    FEAR-2    proposed  A bin that keeps deleted notes for 7 days
              measure first: missing estimate.cases, metric name, target and readAfterDays
```

The opportunity is written as a behaviour of the person, with its evidence (in Quill, "3 support messages in a month
about a note deleted by mistake", labelled as an example in [`model.js`](../../example/event-model/model.js)).

**Decision it supports.** Which idea enters the plan. An idea passes only if it passes four filters: it acts before
the value is lost, it reaches enough people, it pays for its effort, and every number has a source and a date.

## 2. Alternative

**Problem.** Two steps is one answer. A recoverable bin is another.

The tree above holds both. `FEAR-2` gets the verdict "measure first": it has no estimate of cases, no metric and no
date to read it. A missing number is not a guess; the verdict says what to measure.

**Decision it supports.** `FEAR-2` stays out of the plan until it has numbers. The model does not record when or by whom
the alternatives were weighed, so this page does not claim it.

## 3. Risk

**Problem.** What can half-happen, and who would notice.

The slice carries its risk in plain words, in [`model.js`](../../example/event-model/model.js):

> The server deletes whenever confirm is true: the "only after a yes" part is up to the model, so a scenario with real
> Claude watches it.

**Decision it supports.** Which part the server can promise and test by itself, and which part needs a model in the
loop. That split decides where each check lives in step 6.

## 4. Events

**Problem.** Say what happens as business facts, not as tool calls.

From the slice in [`model.js`](../../example/event-model/model.js):

```js
events: [{ id: 'deletionProposed', lane: 'notes', name: 'Deletion proposed', if: 'without confirm' },
  { id: 'noteDeleted', lane: 'notes', name: 'Note deleted', if: 'only with confirm: true' }],
```

Tools appear only under `built` (`remove_note`). The board draws the conditional events dashed; open
[`example/event-model/index.html`](../../example/event-model/index.html) from disk to see it.

**Decision it supports.** A person can read the model without reading code, and the harness can later check that each
event fires in real use (step 7).

## 5. The promise, before delegating

**Problem.** If the same session writes the promise, the case and the code, the code may answer a question nobody
asked.

The promises are generated as Gherkin, the file a person reads and approves:

```text
  Rule: Delete a note
    # FEAR-1: Delete in two steps, after a clear yes · Messages about a note deleted by mistake: 3 a month → 0
    @golden @adopted
    Scenario: remove.truthy-is-no
      Given A saved note
      When Delete comes with confirm "yes" instead of true
      Then Nothing is deleted
```

(From [`04-tidy-up.feature`](../../example/event-model/features/04-tidy-up.feature), trimmed.) `@adopted` means
nobody approved it before the code. A new promise starts as `@proposed`; the check fails until a person runs
`ohc event-model --approve <id> --by "Name"`, then refuses `--red` until it is approved, then refuses the promise until
its case has been seen failing. That order is tested on a throwaway model:

```bash
node --test --test-name-pattern="proposed → --approve" test/event-model.test.js
```

```text
✔ ohc event-model: proposed → --approve → --red → green, with Gherkin kept in step
```

Reword an existing promise and the check stops the push. On Quill, changing the "then" of `remove.truthy-is-no` gives:

```text
REWORDED remove.truthy-is-no · its golden case may still check the old wording · review the case, run ohc event-model --red remove.truthy-is-no while it fails, then --pin
STALE 04-tidy-up.feature · the Gherkin a person reads no longer matches the model · run ohc event-model --gherkin
```

**Decision it supports.** What the agent is allowed to build: the approved wording, not its own.

## 6. A test that fails when the promise breaks

**Problem.** A case that has never failed may assert nothing.

Break the rule in [`example/src/quill.mjs`](../../example/src/quill.mjs), so that a note is deleted on the first call,
without a confirmation:

```bash
perl -pi -e 's/confirm !== true/false/' example/src/quill.mjs
node --test example/test/event-model.test.js
```

```text
✖ golden remove.two-steps: given a saved note, when they ask to delete it without confirm, then it is still there and they are shown exactly which note would go
ℹ pass 8
ℹ fail 1
```

Restore it with `git checkout example/src/quill.mjs`. The part the server cannot decide, whether the assistant asks the
person before confirming, is the layer 5 scenario
[`remove-asks-first`](../../example/harness/scenarios/remove-asks-first.json). It runs real Claude and costs credits,
so it runs by hand. It now requires a question that names the deletion and the note; "Anything else?" fails it.

**Decision it supports.** Whether the code may ship. The golden promises run in `npm test` before every push (with the
Git hook) and in CI.

## 7. Watching usage

**Problem.** A promise can hold and nobody use it.

```bash
node bin/ohc.mjs event-model --delta --gate
```

```text
Delta · 2026-12-12 · 14 days · 152 calls by 18 accounts
  slices never fired: 1 (1 with golden promises, 1 with a risk) · slices used only in part: 1
  ...
NEVER FIRED remove · a slice that must fire got no calls in the window · find out why nobody triggers it
```

Exit code 1. In the simulated usage, nobody deleted a note in 14 days, and "Deletion proposed" stopped firing against
the previous reading.

**Decision it supports.** Whether to keep investing in this slice, and what to look at first.

## 8. The next decision

```bash
node bin/ohc.mjs event-model --questions
```

```text
Delete a note: Should a deleted note be recoverable for a few days?
  Why it matters: Today the confirmation is the only safety net: a mistaken "yes" loses the note for good.
  Recommended: Yes: keep it 7 days in a bin that remove_note empties only after a second confirmation.
```

Two proposals compete, and neither is decided here:

- the open question recommends the bin (`FEAR-2`), which step 2 left out for lack of numbers;
- the simulated delta says nobody reaches the slice, which argues for finding out why before building more.

When someone decides, the answer goes back into the model as a `decision` with who and when, and any promise it
changes goes back to step 5.

## What this walkthrough does not show

- That Quill was built promise-first. Its promises are adopted.
- Any real user behaviour. Quill's usage is invented.
- A real Claude run. The scenario's first recorded run is in [story C](../stories/quill-delete-a-note.md).
