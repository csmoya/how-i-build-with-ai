# How I Build with AI

**Ship code an AI agent wrote without finding out from your users that it broke.** Every promise the product makes
has a test that fails when the promise breaks, every push is stopped if something got riskier, and real usage says
what to build next.

I am Carlos Moya, a product manager. I am building Memory Brain, an MCP server that gives AI assistants a memory of
your work. It is about 18,000 lines of JavaScript, and Claude wrote most of them. This repository shows how I decide
what the agent builds, how I check what it built, and how usage tells me what to decide next. The checks are open
source and run on a small invented server, Quill. Memory Brain stays private.

**[Try the interactive demo](https://csmoya.github.io/how-i-build-with-ai/)** · Break a working tool search and restore it in your browser.

## One failure, from the top

In production, an assistant tried to save an article to Memory Brain. It found five tools, but none could
save the article. The same thing happened when it tried to identify the connected account. In both cases,
the failure happened before the assistant could call the right tool.

I changed how the tools were described for search. To check whether the change helped beyond the examples
I had worked on, I measured how often the right tool appeared in the first five results on two sets of queries.

| Query set | Before | After |
|---|---|---|
| Working set | 47 of 50 | 50 of 50 |
| Separate set | 46 of 62 | 53 of 62 |

Nine queries in the separate set still fail. Later, when terms were removed again, 2 queries were lost on the local
evaluator and 3 on the real check with Claude Code. Those are aggregates from Memory Brain's internal record; the
queries and the code stay private. The [full story](docs/stories/memory-brain-tool-discovery.md) says what each number
means and what it does not.

![The loop: decide the promise, see its test fail, delegate the code, gate every push, read real usage, decide again](docs/img/how-i-build.svg)

## Two ways in

- **[Product walkthrough](docs/walkthroughs/product.md)**, about 5 minutes. One decision on Quill, deleting a note,
  from intention to promise, to a test that fails when the promise breaks, to what usage says next.
- **[Engineering walkthrough](docs/walkthroughs/engineering.md)**, about 5 minutes. How tool discovery, tool contracts
  and independent tests are checked, and what each check does not promise.

Each step names the problem and the decision it supports and, where a command applies, gives the command to run from
a checkout and its real output.

The [demo source](docs/index.html) also runs offline from a checkout (`open docs/index.html`). It breaks Quill's tool contract for real in your browser,
with the same search model the tests use, and puts it back.

## Three stories

- [A. Memory Brain: the tool the search did not return](docs/stories/memory-brain-tool-discovery.md), with the
  recorded numbers above.
- [B. Quill: 0 of 3 in Spanish with a green baseline](docs/stories/quill-spanish-queries.md), and what a green gate
  guarantees.
- [C. Quill: deleting a note](docs/stories/quill-delete-a-note.md): contract, negative test, and a simulated usage delta.

[What I got wrong](docs/stories/README.md#what-i-got-wrong) lists what an outside review found in this repository, with
the evidence and the fix.

## What the checks are

`ohc` is the command line in this repository. Each layer answers one question:

| Layer | Question | Command |
|---|---|---|
| 0 | Does the code have mistakes a linter sees without running it, and is it written in English? | ESLint, `ohc english` |
| 1 to 3 | Does each tool do what it promises, for any input, as seen by someone who never read the code? | `npm test` |
| 4 | Is any function getting riskier to change, and do the tests catch real faults? | `ohc complexity`, `ohc crap`, `ohc stryker-ranges`, `ohc mutation-changed` |
| 5 | Does the model use the tools the way a careful person would? | `ohc scenarios` (real Claude, paid) |
| 6 | Does search bring back everything it should? | `ohc retrieval` |
| 7 | Can the model find the right tool at all? | `ohc discovery` |
| 8 | Does the product keep the promises the business makes, and why is each part built? | `ohc event-model` |
| 9 | Can anyone see or change what is not theirs? | `ohc permissions` |
| 10 | Which cases are missing, according to what real agents did? | `ohc cases` |

This is not a coding agent and does not replace one. It checks what whichever agent you use has written.

## When each check runs

The Git hook runs once you install it (`npm run hooks`). The agent hook is wired for Claude Code and Codex in this
repository: it runs the fast discovery check right after the agent edits Quill's tools, so the agent hears about a
lost query while it still has the context. In Claude Code the same script does two more things: an edit to a test a
person agreed on, or to a baseline, waits for a person's yes; `npm test` runs when the agent ends a turn, so a
failure sends it back to work once, and if it is still red the person is told; and a protected check changed through the shell is reported at that moment. If the hook
itself breaks, an edit waits and the turn does not end quietly. A shell command that writes to a
protected check waits for a person too. Codex is wired the same way, with a refusal where Claude Code asks; both were
checked live. In CI, `ohc protected` fails a pull request that changes a protected check until a person labels it. `OHC_AGENT_HOOK=off` turns it off; Codex asks you to trust it first.
[`AGENTS.md`](AGENTS.md) gives the agent the one command and the rules.

| Check | Before a push (hook installed) | CI | From the agent (hook) |
|---|---|---|---|
| Lint | Only if ESLint is installed locally | Yes | No |
| `npm run types` (the TypeScript compiler on the JavaScript) | Yes, after `npm install` | Yes | No |
| `ohc protected` (protected checks changed against the base) | No | Pull requests fail without a person's label; pushes are reported | No |
| `ohc review` (a fresh-context reader for bugs and one for security; a second one checks each finding) | No | No | By hand, when a change is ready for a person; `--eval` scores the reviewer on known cases |
| `ohc branches` (every branch is finished or open for a written reason) | No | No | Yes; the agent hook says it once when a turn ends on such a branch |
| `ohc differential` (same calls, base commit and now) | No | No | Yes, before merging a change meant to keep behaviour |
| `ohc english` (names and comments in English) | Yes | Yes | Yes, after an edit to watched code |
| `npm test`: layers 1 to 3, golden promises, and the permissions matrix through `ohc permissions` on the example | Yes | Yes | Yes, when the agent ends a turn (Claude Code) |
| `ohc complexity`, `ohc crap --ratchet`, `ohc stryker-ranges` | Yes | Yes | No |
| `ohc retrieval` | Yes | Yes | No |
| `ohc discovery` (the search model, milliseconds) | Yes | Yes | Yes, after an edit to a watched file |
| `ohc event-model` (model checks, fingerprints, observed red) | Yes | Yes | No |
| `ohc discovery --real` (Claude Code's own search) | Only when the tools changed; warns without a CLI or key | When an API key is set | No |
| `ohc mutation-changed` | No | Plan only | No |
| `ohc metrics` (the trend line) | No | Printed, not saved | No |
| Full mutation run, `ohc scenarios` | No | Only when started by hand | No |
| `ohc event-model --examine`, `--approve`, `--red`, `--ost`, `--read-usage`, `--risk`, `--delta`; `ohc cases` | No | No | No |

Everything in the table can also be run by hand; `npm run gates` runs the eight gate commands at once.
[`test/triggers.test.js`](test/triggers.test.js) fails if the hook or CI stop running one of them, and it allows a gate
to be covered through a named test in `npm test` instead of running twice. The agent hook, the live check behind it, its phase and the
condition for removing it are in [docs/agent-hook.md](docs/agent-hook.md).

## Against the usual testing pyramid

The pyramid people draw for coding agents has six levels. This is where each one is here, and what is missing.

| Level | Here | Missing |
|---|---|---|
| Types, lint, build | ESLint, `ohc english`, the complexity ratchet, and `npm run types`: the TypeScript compiler reads the plain JavaScript (`checkJs`, `strict` except implicit `any`), tests included. None of them run the code | A parameter nobody annotated is `any`, so a wrong argument to such a function is not seen. Null checks, wrong imports and extra arguments are |
| Unit | `npm test`, with each golden promise seen failing once before it counts (`ohc event-model --red`) | |
| Integration | The acceptance tests start the real server process and talk to it over stdio, across restarts; [`two-processes.test.js`](example/test/two-processes.test.js) runs two servers on one state file at once. Nothing is mocked | Quill has no database or outside service to get wrong |
| End to end | `ohc scenarios`: real Claude uses the tools on seeded data in 22 conversations, three runs each, and the verdict is computed, not judged by a model. `ohc differential` sends the same generated calls to the server at a base commit and now, and compares every answer and the state left behind | Scenarios are paid and not deterministic, so they run by hand and gate nothing. The differential says that behaviour changed, not whether it should have |
| Property-based | [`properties.test.js`](example/test/properties.test.js): limits, idempotence, a round trip, and the search compared with a slow one written from the rule. [`contract-properties.test.js`](example/test/contract-properties.test.js): rules written from the tool list alone ("Read-only", the input schemas, "without confirm it only shows"). A failure is reported on the smallest input that still fails ([`property.mjs`](example/test/property.mjs)) | Nothing yet on dates or permissions |
| Model checking (TLA+) | [`save-protocol.mjs`](example/design/save-protocol.mjs) tries every order of steps of six designs for the shared state file and prints the shortest order that loses a write. Four break, one of them the design Quill had. [`model-based.test.js`](example/test/model-based.test.js) then replays every order the model allows for the implemented design, 38 for one call each and 414 for two, against the real store on a real file | Plain JavaScript, not TLA+: two or three processes, two calls each. The sixth design is the code to the letter, with the check and the write as two steps, and it breaks: a process stalled exactly between them for longer than the stale time still overwrites. Closing that needs a compare-and-swap the file system does not give a single file |

Three things here are not on that pyramid: whether the model can find the tool at all (`ohc discovery`), whether
anyone can see what is not theirs (`ohc permissions`), and what real usage says is missing (`ohc cases`,
`ohc event-model --delta`).

## Quick start

![ci](https://github.com/csmoya/how-i-build-with-ai/actions/workflows/ci.yml/badge.svg)
![node](https://img.shields.io/badge/node-22%2B-blue)
![deps](https://img.shields.io/badge/runtime%20deps-acorn%20only-blue)
![license](https://img.shields.io/badge/license-MIT-green)

You need Node 22 or later. The only runtime dependency is `acorn`. Nothing here needs an API key.

```bash
git clone https://github.com/csmoya/how-i-build-with-ai && cd how-i-build-with-ai
npm install
npm test                 # the checks themselves and the example server
npm run gates            # complexity, CRAP, Stryker ranges, retrieval, discovery, the event model, permissions and English
open docs/index.html     # the demo
node bin/ohc.mjs         # the list of commands
```

If you work here with Claude Code, the agent writes with [ponytail](https://github.com/DietrichGebert/ponytail),
someone else's plugin, pinned to a release: the smallest change that solves the task, without cutting validation or
security. The checks here judge what it wrote. Install it once per clone with
`claude plugin install ponytail@ponytail --scope local`; [the agent hook page](docs/agent-hook.md#how-the-agent-writes-ponytail-not-a-copy)
says why it is a plugin and not a copy, and how Codex gets it.

To use it on your own project, install it with `npm install -D github:csmoya/how-i-build-with-ai` and write a
`harness.config.json`; [the reference](docs/reference.md#use-it-on-your-own-project) has the steps.

## The example's board

Quill's event model, its opportunity tree and its usage readings open from disk in
[`example/event-model/index.html`](example/event-model/index.html). The numbers on it are invented.

![The board's tree view: the outcome, its opportunities, evidence, questions and ideas](docs/img/board-tree.png)

## Reference

[docs/reference.md](docs/reference.md) has how every layer works:

- [The layers and their exit codes](docs/reference.md#the-layers), [quick start with real output](docs/reference.md#quick-start)
- [Complexity and CRAP](docs/reference.md#complexity-and-crap-ratchets-not-targets),
  [mutation on what changed](docs/reference.md#mutation-on-what-changed-and-a-self-check-for-the-config)
- [Retrieval](docs/reference.md#retrieval-hit-rate-is-not-recall),
  [discovery](docs/reference.md#discovery-a-model-of-the-search-checked-against-the-real-one),
  [scenarios with real Claude](docs/reference.md#scenarios-real-claude-deterministic-verdicts)
- [The event model](docs/reference.md#event-model-the-business-as-tests) and
  [its delta against real usage](docs/reference.md#delta-against-real-usage)
- [Permissions](docs/reference.md#permissions-matrix-nobody-sees-or-changes-what-is-not-theirs),
  [usage to cases](docs/reference.md#usage-to-cases-what-production-says-the-harness-is-missing),
  [trend](docs/reference.md#trend)
- [What I learned building it](docs/reference.md#what-i-learned-building-it),
  [layout](docs/reference.md#layout), [what is not here](docs/reference.md#what-is-not-here)

## Author

Built by **Carlos Moya** ([@csmoya](https://github.com/csmoya)). See also
[Open Company Brain](https://github.com/csmoya/open-company-brain). MIT licensed.
