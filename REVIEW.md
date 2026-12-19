# What a review of this repository looks for

Read by `ohc review` and by anyone reviewing a change here. Keep it short: it goes into every review.

A failure here is one of these:

- A check that says "passed" when it did not measure. Exit 2, could not measure, is never a pass.
- A check that can no longer fail: a gate that swallows an error, a test that asserts nothing, a baseline that moves.
- A protected check weakened without a person deciding it (`agentHook.protect` in `harness.config.json`).
- Quill losing or corrupting a note or a task, or accepting an argument its own schema forbids.
- What a tool tells the model missing from `structuredContent`: the model is handed that part, not the text.
- A document that says something the code does not do. The numbers in the docs are measured; a changed number needs its run.
- Anything from a private project in this public repository: names, paths, addresses.

Do not comment on:

- Style, naming, formatting or line length. The linter and the complexity gate own those.
- The naive wording of `remove_note`. It is deliberate; `docs/stories/quill-delete-a-note.md` says why.
- The gap between the lock check and the rename in `example/src/store.mjs`. It is known and modelled in
  `example/design/save-protocol.mjs`.

Leave alone: `example/harness/scenarios/history.jsonl`, `**/*baseline.json`, `docs/demo/`, `package-lock.json`.
