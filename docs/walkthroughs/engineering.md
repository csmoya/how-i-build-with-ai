# Engineering walkthrough: discovery, contracts, independent tests

[README](../../README.md) · [Product walkthrough](product.md) · [Stories](../stories/README.md) ·
[Demo](../index.html) · [Reference](../reference.md)

Three questions an engineer asks of an MCP server written mostly by an agent. Can the model find the tool? Does the
tool keep its contract? Was it checked by something other than the session that wrote it? Each step has the problem, a
command you can run, its real output, the decision it supports, and what it does not promise.

**Prepared checkout.** Node 22 or later, then:

```bash
git clone https://github.com/csmoya/how-i-build-with-ai && cd how-i-build-with-ai
npm install
```

Nothing below needs an API key. Where a step depends on a model run, it says so and quotes the recorded result.

**Design before, inspection after.** The tool contract and the discovery queries are design: they say what the model
should see and find, and they exist before the code changes. Acceptance tests, the blind examiner, the permissions
matrix and mutation are inspection: they check code that already exists.

## 1. Tool discovery

**Problem.** In Claude Code the model sees only tool names until it searches. A tool the search does not return does
not exist for the model. In Memory Brain this was a production failure ([story A](../stories/memory-brain-tool-discovery.md)).

```bash
node bin/ohc.mjs discovery
```

```text
x guardar una nota                         ->
x borrar una nota                          ->
x lista de tareas                          ->
en     hit@1 12/14  hit@5 14/14
es     hit@1 0/3  hit@5 0/3
total  hit@1 12/17  hit@5 14/17
tools 8 · approx. tokens of tools/list 813
Discovery gate: every query in the baseline is still found.
```

The search is modelled in [`src/discovery/scorer.mjs`](../../src/discovery/scorer.mjs): per query word, +12 for a whole
part of the tool name, +4 for a word in `anthropic/searchHint`, +2 for a word in the description, no term frequency.
It runs in milliseconds, so it gates every push. `ohc discovery --real` asks Claude Code's own search and is the source
of truth; the pre-push hook runs it only when what the search reads has changed.

Now a deliberately worse tool list, kept in the repository:

```bash
node bin/ohc.mjs discovery --tools example/harness/discovery/tidier-tools.json
```

```text
  lost: "write this down" -> no tool at all: no word of the query scores
  lost: "remember this idea" -> no tool at all: no word of the query scores
Discovery gate: 2 queries that were found are now lost.
```

Exit code 1, with the total still at 14 of 17: two Spanish queries were won, two English ones lost.

**Decision it supports.** Whether a change to a tool's name, description or hint may ship.

**What it does not promise.** That the three Spanish queries work (they are not in the baseline, so the gate is green
while they fail), that the real search agrees beyond the five queries checked with it, or that a hit has a good reason.
[Story B](../stories/quill-spanish-queries.md) goes through each.

## 2. Contracts

**Problem.** The tool list is the only thing the model reads. If behaviour and contract disagree, the model is wrong
through no fault of its own.

The contract is [`example/src/tools.mjs`](../../example/src/tools.mjs): names, descriptions, input schemas. Three
checks hold the code to it from the outside.

Black-box tests that talk to the server process over stdio, through the protocol only:

```bash
node --test example/test/acceptance.test.js
```

```text
✔ the contract: every tool in tools/list has a description and an object input schema
✔ "only after a clear yes": a preview of remove_note leaves the note in place, across processes
✔ what one process writes, the next one reads
✔ a bad argument is a tool error the model can read, not a protocol failure
ℹ tests 4
ℹ pass 4
ℹ fail 0
```

Every tool called as every kind of caller, with arguments that point at the owner's data:

```bash
node bin/ohc.mjs permissions
```

```text
member      10 tools · respond 7 · refuse 3
guest       10 tools · respond 5 · refuse 5
stranger    10 tools · respond 4 · refuse 6
demo        10 tools · respond 2 · refuse 8
Permissions gate: no leaks, the owner untouched, every tool classed and unchanged
```

The baseline gives each tool a declared class (`read`, `write`, `destructive`, `sharing`); a new tool fails the gate
until a person classes it. The gate was seen failing on a deliberately leaky adapter
([`test/fixtures/leaky-permissions-adapter.mjs`](../../test/fixtures/leaky-permissions-adapter.mjs)).

And the golden promises of the event model, each a test named after the business rule it protects (see the
[product walkthrough](product.md#6-a-test-that-fails-when-the-promise-breaks), where one is broken and fails).

**Decision it supports.** Whether behaviour still matches what the model is told, for the owner and for everyone else.

**What it does not promise.** Quill's four acceptance tests are the shape of the layer, not a full contract suite.
The permissions matrix finds leaks that reach its seals and canaries; data the probe cannot reach would read as no
leak, which is why it also fails when a probe never reaches what an identity may see.

## 3. Independent tests

**Problem.** When one session writes the code, the tests and the scenarios, a green suite only proves that the session
agrees with itself.

Three ways this repository gets a second opinion:

- **Acceptance tests from the contract alone.** The rule in
  [`acceptance.test.js`](../../example/test/acceptance.test.js) is who writes them: a session or person that has seen
  only the public contract. Recorded in Memory Brain: an independent session that saw only the public contract wrote
  acceptance tests, and its first pass found 10 gaps in 84 cases, among them inputs silently truncated at a limit and a
  batch left half-written when one item failed. This page does not claim Quill's four tests were written that way.
- **A source-blind examiner.** `ohc event-model --examine` gives each golden promise and the public tool contract to
  the coding agent you already use (Claude Code or Codex, run locally) and nothing else: no source, no existing case.
  The agent writes a check; the harness runs it against a fresh server. It needs a local agent, so it runs by hand.
  Recorded on Quill: Claude Code's blind checks held for all eight promises; with the rule behind
  `remove.truthy-is-no` broken on purpose, Codex's blind check failed with "The saved note should still be findable".
  The plumbing is tested with a scripted agent:

  ```bash
  node --test --test-name-pattern="scripted agent|examineSpec" test/event-model.test.js
  ```

  ```text
  ✔ examineSpec runs the blind check on a fresh server: holds, broken, or not examined
  ✔ ohc event-model --examine with a scripted agent: claude prints the check, codex writes it to its output file
  ```

- **Mutation.** Stryker changes the code and checks that some test fails. A full run on the example scored 69.2 %,
  above its 60 % floor, with 65 survivors left in on purpose ([reference](../reference.md#mutation-on-what-changed-and-a-self-check-for-the-config)).
  It is not a dependency and runs by hand or on demand in CI.

**Decision it supports.** How much to trust a green suite before the code ships.

**What it does not promise.** The examiner is only as independent as the contract it reads: a vague description gives
a vague check, and a failing blind check can mean the code is wrong or the contract does not say enough. Both are
findings, and a person has to tell which.

## What runs where

The checks in steps 1 and 2 run before a push (with the Git hook) and in CI. The examiner, mutation and the scenarios
with real Claude run by hand. The full table is in the [reference](../reference.md#when-each-check-runs), and
[`test/triggers.test.js`](../../test/triggers.test.js) fails if the hook or CI stop running a gate.
