# How I Build with AI

**Every test was green. The code the agent wrote was still losing data.**

| What was wrong | The tests | What caught it |
|---|---|---|
| Two assistants open at once wrote over each other: 20 of 40 new notes survived | All green | [A test that runs two real processes](docs/stories/README.md#found-later-two-quill-processes-on-one-file-overwrote-each-other) |
| One malformed tag was saved, and from then on every search killed the server | All green | [Rules written from the tool's own contract](docs/stories/README.md#found-later-quill-accepted-what-its-own-schemas-forbid) |
| Claude opened a note and was handed its id, not its text | All green | [Real Claude using the tools](docs/stories/README.md#found-later-claude-was-handed-the-notes-id-not-the-note) |

Quill is the small notes server in this repository. Quill is invented: it was built for this repository and has no users. The bugs were not:
the agent wrote them into Quill's code, in real runs they lost notes on disk while the tests stayed green, and each link has the evidence, the commit and the fix.

I am Carlos Moya, a product manager. I am building Memory Brain, an MCP (Model Context Protocol) server that gives AI
assistants a memory of your work: about 18,000 lines of JavaScript, most of them written by Claude. When the same agent writes the code and the
tests, a green suite only proves that it agrees with itself. This repository is what I put around it: `ohc`, a command
line of checks you can run on your own project, and the way I decide what the agent builds. Each thing the product
promises a user is one sentence (given, when, then) with a test that must be seen failing first. I call them promises;
the golden ones are those that must never break. [How to write them](docs/reference.md#event-model-the-business-as-tests).

**[See it break in your browser](https://csmoya.github.io/how-i-build-with-ai/)**, with nothing to install ([source](docs/index.html)).

## Where it comes from: a failure in production

The same thing happened in production. An assistant tried to save an article to Memory Brain. It looks for a tool by
searching the tool list with the user's words; the search gave it five tools, and none could save it. The tests were green because none asked an assistant
to find the tool. I changed how the tools are described and measured again with 62 requests I had not used while
changing them: in Memory Brain, the right tool was in the first five results for 46 of 62 before and in 53 of 62 after. Nine still fail. [The full story](docs/stories/memory-brain-tool-discovery.md) says what
those numbers mean and what they do not. Memory Brain's code stays private; what I learned from it is here.

## Try it in two minutes

![node](https://img.shields.io/badge/node-22%2B-blue)
![license](https://img.shields.io/badge/license-MIT-green)

You need Node 22 or later. No API key.

```bash
git clone https://github.com/csmoya/how-i-build-with-ai && cd how-i-build-with-ai
npm install
npm test
```

Everything passes. Now make Quill delete a note without asking first, and run its promises again:

```bash
perl -pi -e 's/confirm !== true/false/' example/src/quill.mjs
node --test example/test/event-model.test.js
```

```text
✖ golden remove.two-steps: given a saved note, when they ask to delete it without confirm, then it is still there and they are shown exactly which note would go
ℹ pass 8
ℹ fail 1
```

What fails is a promise to the user, in a sentence anyone on the team can read. Put the line back with
`git checkout example/src/quill.mjs`.

## How it works

![The loop: decide the promise, see its test fail, delegate the code, gate every push, read real usage, decide again](docs/img/how-i-build.svg)

The person decides at both ends: what the product promises before the agent writes code, and what to build next once
people use it. In between, a promise does not count until its test has been seen failing, and when the agent (Claude Code or Codex)
tries to edit a protected check, the edit waits for a person's yes. Protected checks are the files you list in
`harness.config.json`: tests, baselines, the hook itself ([how](docs/agent-hook.md)).

## Use it on your project

`ohc` needs Node 22. `only-here`, `branches` and the hooks work on any Git repository; `complexity` and `crap` read
JavaScript. Look at your own repository without installing anything:

```bash
# the most complex functions
npx -y -p github:csmoya/how-i-build-with-ai ohc complexity
# branches with work nobody has finished or explained
npx -y -p github:csmoya/how-i-build-with-ai ohc branches
# work that would be lost if this computer broke tonight
npx -y -p github:csmoya/how-i-build-with-ai ohc only-here
```

| If you worry that | Use | It needs |
|---|---|---|
| The agent says it is done and the tests fail | [The agent hook](docs/agent-hook.md) | Claude Code or Codex |
| The agent says all is well and does not say what it never ran | [`ohc checks`](docs/reference.md#checks-one-table-per-change-with-what-did-not-run) | Your list of commands |
| The agent will change the test instead of the code | The same hook, and [`ohc protected`](docs/reference.md#protected-checks-in-ci) | Claude Code or Codex |
| The code gets harder to change with every push | [`ohc complexity`, `ohc crap --ratchet`](docs/reference.md#complexity-and-crap-ratchets-not-targets) | A Node.js project |
| A chat stops at 80 % and nobody knows what was left | [`ohc loose-ends`, `ohc close`](docs/reference.md#loose-ends-what-a-chat-leaves-and-whose-move-it-is) | Git; the agent hook (Claude Code or Codex) for the question at the end of a turn |
| The computer breaks and the work was only there | [`ohc only-here`](docs/reference.md#only-here-what-would-go-with-this-computer) | Git |
| Whoever wrote the change is also the one reviewing it | [`ohc review`](docs/reference.md#review-a-reader-with-a-fresh-context-before-a-person) | The Claude Code CLI; it costs model time |
| The assistant never finds the right tool | [`ohc discovery`](docs/reference.md#discovery-a-model-of-the-search-checked-against-the-real-one) | An MCP server and a list of queries |
| A tool shows someone what is not theirs | [`ohc permissions`](docs/reference.md#permissions-matrix-nobody-sees-or-changes-what-is-not-theirs) | An MCP server and a small adapter |
| You add checks and cannot tell whether work got better | [`ohc numbers`](docs/reference.md#numbers-what-the-history-of-the-base-says) | Git |
| You fix what usage showed and never learn whether it worked | [`ohc learn`](docs/reference.md#learn-a-daily-loop-over-real-usage) | Your usage data |
| You ship it, it works, and nobody uses it | [`ohc event-model --delta`](docs/reference.md#delta-against-real-usage) | Your promises written down, and your usage data |

[The reference](docs/reference.md#use-it-on-your-own-project) has the setup and every other check. Or give
[`INSTALL.md`](INSTALL.md) to your agent: it is written for Claude Code or Codex, and says where to stop and ask you. This is not a coding
agent and does not replace one: it checks what whichever agent you use has written.

**New in 0.5.0: a daily loop over real usage that remembers.** Every day I read yesterday's usage, found
something, fixed it, and never checked whether the fix worked: each day started from zero, with a new throwaway script.
[`ohc learn`](docs/reference.md#learn-a-daily-loop-over-real-usage) keeps the same counts every day (calls, accounts,
errors by gist, tools) and a ledger of findings that carries over. An error never seen opens a finding. A fix goes out
with its hypothesis written first (which metric moves, which way, from which day), and once its window has closed,
`learn` compares it with the same number of days before: better, same, worse, or too little data, which is what a
handful of users gives you most days and it says so instead of guessing. A finding that comes back after its fix is a
regression, at the top of the report. With `learning.model` it also reviews your event model before each day: commits
to the code since the model last changed, and tools in use that the model never names. Either one keeps a loose end
open until someone updates the model. It calls no model and edits nothing: choosing the fix stays with you.
Also in 0.5.0: [`ohc numbers`](docs/reference.md#numbers-what-the-history-of-the-base-says) reads from Git how much
work was taken back or redone and how long it took to reach main.

**In 0.4.0: the review on the other model, and lessons kept as code.** A change written with Claude Code was
reviewed by Claude too. `review.verifier` now puts Codex (or Claude, the other way round) on every finding, and a
finding fails the change only when the other model reproduces it. Two things an agent kept getting wrong became checks
instead of reminders: the agent hook refuses removing the worktree the shell stands in and a bare `sleep`, and
`ohc untouched` fails the pre-push when the tests changed the working tree. The ideas came from reading
[noodle](https://github.com/poteto/noodle); the rule behind them is the one in [`AGENTS.md`](AGENTS.md#what-makes-each-rule-hold):
a lesson that only a text states holds as long as the agent remembers it.
In 0.4.1, `--config` after `--` belongs to the command `ohc untouched` runs, so `ohc untouched -- eslint --config x` works.
In 0.4.2, an overdue loose end asks to be closed or followed: `ohc close --follow <id> --until D --why W` moves its date only by saying what it still waits on, and `ohc loose-ends` shows it.

In 0.5.1, at the start of a chat, an overdue loose end that is the agent's own is picked up by that chat once the person's request is done, and only the person's are put to them; `ohc close` ends with what that chat leaves the person (0.5.2: only that chat's, the older ones counted), and the question at the end of a turn asks the agent to end its reply with it.
In 0.5.3, `ohc learn` counts calls by client and names the accounts that removed at least half of what they wrote over 7 days (what the product wrote for them may be what they did not want kept), and its event model review no longer counts merges nor code left out of the model on purpose (`learning.outside`).

**In 0.3.2: loose ends in Codex too.** At the end of a turn that changed files, Claude Code and Codex both ask the
chat to say what it leaves ([how to wire both](docs/agent-hook.md)). Ten rounds of an outside review by Codex found more
than thirty ways the record could lie or lose an item: two chats writing at once, a lock taken over, work behind `assume-unchanged`
or a sparse checkout, a close that failed halfway. Each one fixed has a test that was seen failing first; the few left are written down as limits.

## When each check runs

Before every push (after `npm run hooks`), on the machine that pushes: the lint; the tests; complexity that may not grow (`ohc complexity`,
`ohc crap`); the mutation setup (`ohc stryker-ranges`); search quality (`ohc retrieval`, `ohc discovery`); the promises
(`ohc event-model`); who can see what (`ohc permissions`); and code in English (`ohc english`). A test fails if one stops
running, and the agent cannot skip the hook with `git push --no-verify`. There is no GitHub Actions: nothing runs
after the push, so the hook is the gate. What costs model time or needs a person's judgment runs only when you ask. `ohc private` runs only on your
machine, against a list of names that Git ignores. [The full table](docs/reference.md#when-each-check-runs) says what runs where.

## Keep reading

- **[Product walkthrough](docs/walkthroughs/product.md)**, 5 minutes: one decision, from the intention to what usage says next.
- **[Engineering walkthrough](docs/walkthroughs/engineering.md)**, 5 minutes: what each check proves and what it does not.
- **[What I got wrong](docs/stories/README.md)**: the holes found in these checks, by an outside reviewer and by me, with the
  evidence and the fix.
- **[The reference](docs/reference.md)**: every layer, and [what I learned building it](docs/reference.md#what-i-learned-building-it).
- Two more stories: [0 of 3 in Spanish with a green gate](docs/stories/quill-spanish-queries.md) and
  [deleting a note](docs/stories/quill-delete-a-note.md). Quill's usage numbers are invented, and marked where they appear.

## Contributing

If you work on this repository with Claude Code, it writes with [ponytail](https://github.com/DietrichGebert/ponytail),
someone else's plugin, pinned to a release. Install it once per clone with
`claude plugin install ponytail@ponytail --scope local` ([why](docs/agent-hook.md#how-the-agent-writes-ponytail-not-a-copy)).

Maintained: when a failure gets past these checks, it goes into [What I got wrong](docs/stories/README.md) with the
check that now stops it.

Built by **Carlos Moya** ([@csmoya](https://github.com/csmoya)). See also
[Open Company Brain](https://github.com/csmoya/open-company-brain). MIT licensed.
