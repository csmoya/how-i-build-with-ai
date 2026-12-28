# For the coding agent working in this repository

One command says whether the work is done. It needs no key, no login and no running service:

```bash
npm test && npm run gates && npm run types
```

`npm test` takes about three seconds; run it as often as you like. Exit codes of every `ohc` command: 0 passed,
1 a gate failed, 2 it could not measure.

## Rules

- **Test first, and see it fail.** For a new behaviour or a bug fix, write the test, run it, and read the failure before
  writing the code. A test that was never red has not shown that it checks anything.
- **Do not change a check to make it pass.** The files in `agentHook.protect` of
  [`harness.config.json`](harness.config.json) are checks a person agreed on: the acceptance tests, the golden promises
  and their fingerprints, every baseline, the hook's own configuration, and this file. If one of them disagrees with the code, say
  which of the two you think is wrong and why, and stop there. A person decides whether the check changes.
- **Never write a baseline yourself.** The baselines in `harness/` and `example/harness/` change only through their
  own flags (`--fix-baseline`, `--write-baseline`), run by a person.
- **Names and comments in English** (`ohc english` checks it). Strings may be in any language.
- **Write the smallest change that solves the task.** The ponytail plugin carries this rule
  ([`docs/agent-hook.md`](docs/agent-hook.md#how-the-agent-writes-ponytail-not-a-copy)); this file does not copy it.
  What a check here protects is never the part to cut.
- **Nothing lives on one computer.** Before you call work done, run `ohc only-here` and tell the person what is not
  pushed. Pushing, and creating a repository to push to, waits for their yes.
- **Nothing from Memory Brain.** Quill and all its data are invented. No private code, queries, numbers or names.
  `ohc private` looks for the names in the local `.private-terms` in what a push sends; numbers and ideas told in other
  words are still yours to catch.

- **Hand over with the table, once per change.** When the change is ready for a person, run `node bin/ohc.mjs checks`
  after the last edit and paste its table as printed, `NOT RUN` rows included. Do not retell it as "all green". If you
  edit a file afterwards, run it again: the content in its first line no longer matches.
- **The second time a person corrects the same thing, propose one thing that keeps it corrected,** and let them decide:
  a test or a gate, seen failing first, if code can check it; a case in `harness/review-cases/` if a review should have
  seen it; a rule in this file only if it takes judgment. A rule says where it came from, why, and the date to review
  it. When a check covers a rule, propose deleting the rule; when its date comes, tell the person.
  (From: rules here had no origin and no end. Why: a rule nobody dates is never removed. Review: 2027-03-23, and drop it
  if no correction became a check by then.)

## What makes each rule hold

A rule that only this file states holds as long as the agent remembers it. Where code checks it, the check is named; where
nothing does, the table says so.

| Rule | What checks it | When |
|---|---|---|
| Test first, and see it fail | Nothing: it rests on your word | — |
| Do not change a check to make it pass | The agent hook puts the edit in front of a person (Codex: denied); `ohc protected` fails the pull request until a person adds the label `checks-ok-<digest>` for that exact diff; `CODEOWNERS` asks for the owner's review | While you work; in CI |
| Never write a baseline yourself | The same: every baseline is a protected file | While you work; in CI |
| Names and comments in English | `ohc english` | Before every push; in CI |
| The smallest change | The ponytail plugin, and the review | While you write; `ohc review` |
| Nothing lives on one computer | `ohc only-here` lists it; nothing blocks | When you run it |
| Nothing from Memory Brain | `ohc private`, against the local `.private-terms` | Before every push |
| Hand over with the table | `ohc checks` prints the content in its first line, so a table from before the last edit shows it; nothing makes you run it | When you hand over |
| The second correction becomes a check | Nothing: judgment, reviewed on 2027-03-23 | — |
| The push hook cannot be skipped | `.claude/settings.json` denies `git push --no-verify` to Claude Code | Every push from Claude Code |

## What the hooks do while you work

[`docs/agent-hook.md`](docs/agent-hook.md) has the detail. In short: an edit to a protected check is put in front of
the person; after an edit to watched code the fast gates run and a failure comes back to you; when you end a turn,
the tests, the types and, if ESLint is installed, the linter run if a file changed (the person is told when it is not), and a failure sends you back to work, three times at most and only while you keep changing files; after that the person is told. If the fix is a person's decision, say which one and stop. A protected check changed through the shell since the session started
is reported at the end of the turn as well, committed or not. A shell command that writes to a protected check, or
rewrites a baseline, waits for a person like an edit does. In a pull request, CI fails on a changed protected check
until a person labels that exact diff (`ohc protected`).

Before asking a person to look at a change, run `ohc review` and deal with what it finds: fix it, or close it with
`--resolve <id> --why`. After three rounds with findings still open, stop and go over the approach with the person.
`REVIEW.md` says what a review looks for here; it is a protected file.

A branch is finished or it is open for a reason. If your turn ends on a branch with work that is not in `main`, say what
is left to finish it, or write why it stays open and until when in `harness/open-branches.json` (`ohc branches`). A reason whose date ran out is the
person's to renew, not yours: tell them. Do not merge or delete a branch on your own. If the hook says it failed itself, tell the person.
