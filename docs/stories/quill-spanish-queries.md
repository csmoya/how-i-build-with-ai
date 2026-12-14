# B. Quill: 0 of 3 in Spanish with a green baseline

[All stories](README.md) · [README](../../README.md) · [Demo](../index.html#story-b)

**What kind of evidence this is.** Reproducible from a checkout. Quill and its queries are invented for this
repository; every output below comes from running the command on it.

## The problem

Quill's default tool descriptions and search hints are in English. Three test requests are in Spanish.
All three miss and the gate stays green.

In the [demo](../index.html#try-it), load the Spanish proposal and inspect the hints for `add_note`.
Quill uses `_meta["anthropic/searchHint"]` to give the search engine extra words to match. Compare the
results with the original hints, then restore Quill to repeat the experiment.

```bash
npm install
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

Exit code 0. A person asking in Spanish gets no tool at all, and the check that guards tool search passes.

## What a green gate guarantees here

The gate compares today's run with [`baseline.json`](../../example/harness/discovery/baseline.json), the list of
queries that were found when it was fixed. It guarantees one thing: none of those 14 queries has dropped out of the top
5 of the search model. The three Spanish queries were never found, so they are not in the baseline, and the gate has
nothing to say about them.

It also does not guarantee:

- **That the real search agrees.** The gate runs [a model](../../src/discovery/scorer.mjs) of Claude Code's search, in
  milliseconds. `ohc discovery --real` asks the real one, on five English queries, when the tools change. The model
  and the real search agreed on those five; that is evidence for five queries, not for Spanish.
- **That a hit has a good reason.** Quill has seven searchable tools, so a top 5 holds most of them. "forget what I
  said about coffee" ranks `remove_note` first only because "what" appears in its description.
- **That the total means anything alone.** The gate never compares totals. Run the deliberately worse tool list in the
  repository and see why:

```bash
node bin/ohc.mjs discovery --tools example/harness/discovery/tidier-tools.json
```

```text
x write this down                          ->
x remember this idea                       ->
x guardar una nota                         -> remove_note
en     hit@1 10/14  hit@5 12/14
es     hit@1 2/3  hit@5 2/3
total  hit@1 12/17  hit@5 14/17
tools 8 · approx. tokens of tools/list 803
  lost: "write this down" -> no tool at all: no word of the query scores
  lost: "remember this idea" -> no tool at all: no word of the query scores
Discovery gate: 2 queries that were found are now lost.
```

Exit code 1. Two Spanish queries were won and two English ones were lost, so the total stayed at 14 of 17. A gate on
the total would have passed it. This one names the two losses. If the trade were wanted, someone would have to say so
with `--fix-baseline`, and the change would show in the diff of the baseline file.

## What it costs to leave it

The baseline records what is found today and blocks losing it. It does not push anything forward. Spanish stays at 0
of 3 until someone decides it matters. That is a product decision, not a test result.

## A proposal, not applied

Adding Spanish words to three hints (`guardar apuntar nota` on `add_note`, `borrar eliminar nota` on `remove_note`,
`lista tareas` on `list_tasks`) and keeping every English word gives 3 of 3 in Spanish and loses nothing, on the model.
You can try it in the [demo](../index.html#story-b). I have not applied it, for two reasons:

1. Three queries are the whole Spanish exam. Tuning hints until those three pass is tuning to the test, the same trap
   as a working set at 50 of 50 in [story A](memory-brain-tool-discovery.md). A separate set of Spanish queries should
   come first.
2. The model is not the real search. The change would need `ohc discovery --real` with Spanish queries before it
   counts.

## Links

- Test that the worse list fails while the total stays flat: `a flat total can hide two lost queries` in
  [`test/discovery.test.js`](../../test/discovery.test.js)
- The gate: [`src/discovery/gate.mjs`](../../src/discovery/gate.mjs) ·
  [the reference](../reference.md#discovery-a-model-of-the-search-checked-against-the-real-one)
- The engineering walkthrough, step 1: [tool discovery](../walkthroughs/engineering.md#1-tool-discovery)
