# How I Build with AI

**Every test was green. The code the agent wrote was still losing data.**

| What was wrong | The tests | What caught it |
|---|---|---|
| Two assistants open at once wrote over each other: 20 of 40 new notes survived | All green | [A test that runs two real processes](docs/stories/README.md#found-later-two-quill-processes-on-one-file-overwrote-each-other) |
| One malformed tag was saved, and from then on every search killed the server | All green | [Rules written from the tool's own contract](docs/stories/README.md#found-later-quill-accepted-what-its-own-schemas-forbid) |
| Claude opened a note and was handed its id, not its text | All green | [Real Claude using the tools](docs/stories/README.md#found-later-claude-was-handed-the-notes-id-not-the-note) |

These happened in Quill, the small notes server in this repository. Quill is invented; the bugs were not, and each link
has the evidence, the commit and the fix.

I am Carlos Moya, a product manager. I am building Memory Brain, a server that gives AI assistants a memory of your
work: about 18,000 lines of JavaScript, most of them written by Claude. When the same agent writes the code and the
tests, a green suite only proves that it agrees with itself. This repository is what I put around it: `ohc`, a command
line of checks you can run on your own project, and the way I decide what the agent builds.

**[See it break in your browser](https://csmoya.github.io/how-i-build-with-ai/)**, with nothing to install ([source](docs/index.html)).

## Try it in two minutes

![ci](https://github.com/csmoya/how-i-build-with-ai/actions/workflows/ci.yml/badge.svg)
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
people use it. In between, a promise does not count until its test has been seen failing, and an agent's edit to a
protected check waits for a person's yes.

## Use it on your project

Look at your own repository without installing anything:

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
| The computer breaks and the work was only there | [`ohc only-here`](docs/reference.md#only-here-what-would-go-with-this-computer) | Git |
| Whoever wrote the change is also the one reviewing it | [`ohc review`](docs/reference.md#review-a-reader-with-a-fresh-context-before-a-person) | The Claude Code CLI; it costs model time |
| The assistant never finds the right tool | [`ohc discovery`](docs/reference.md#discovery-a-model-of-the-search-checked-against-the-real-one) | An MCP server and a list of queries |
| A tool shows someone what is not theirs | [`ohc permissions`](docs/reference.md#permissions-matrix-nobody-sees-or-changes-what-is-not-theirs) | An MCP server and a small adapter |
| You ship it, it works, and nobody uses it | [`ohc event-model --delta`](docs/reference.md#delta-against-real-usage) | Your promises written down, and your usage data |

[The reference](docs/reference.md#use-it-on-your-own-project) has the setup and every other check. This is not a coding
agent and does not replace one: it checks what whichever agent you use has written.

## When each check runs

On your machine before a push, once you run `npm run hooks`, and in CI on `main` and on pull requests: the tests and
`ohc complexity`, `ohc crap`, `ohc stryker-ranges`, `ohc retrieval`, `ohc discovery`, `ohc event-model`,
`ohc permissions` and `ohc english`. Before a push, and in `ohc checks`, `ohc private` looks for the names of a local list
that Git ignores, so nothing private is published. What costs money or needs a person's judgment runs only when you ask for it.
[The full table](docs/reference.md#when-each-check-runs) says what runs where, and a test fails if one of these stops running.

## Where it comes from

In production, an assistant tried to save an article to Memory Brain. It found five tools, and none could save it. I
changed how the tools are described and measured again on queries I had not worked on: the right one was in the first five
results for 46 of 62 before and in 53 of 62 after. Nine still fail. [The full story](docs/stories/memory-brain-tool-discovery.md) says what
those numbers mean and what they do not. Memory Brain's code stays private; what I learned from it is here.

## Keep reading

- **[Product walkthrough](docs/walkthroughs/product.md)**, 5 minutes: one decision, from the intention to what usage says next.
- **[Engineering walkthrough](docs/walkthroughs/engineering.md)**, 5 minutes: what each check proves and what it does not.
- **[What I got wrong](docs/stories/README.md)**: the holes found in these checks, by an outside reviewer and by me, with the
  evidence and the fix.
- **[The reference](docs/reference.md)**: every layer, and [what I learned building it](docs/reference.md#what-i-learned-building-it).
- Two more stories: [0 of 3 in Spanish with a green gate](docs/stories/quill-spanish-queries.md) and
  [deleting a note](docs/stories/quill-delete-a-note.md). Quill's usage numbers are invented, and marked where they appear.

If you work on this repository with Claude Code, it writes with [ponytail](https://github.com/DietrichGebert/ponytail),
someone else's plugin, pinned to a release. Install it once per clone with
`claude plugin install ponytail@ponytail --scope local` ([why](docs/agent-hook.md#how-the-agent-writes-ponytail-not-a-copy)).

Built by **Carlos Moya** ([@csmoya](https://github.com/csmoya)). See also
[Open Company Brain](https://github.com/csmoya/open-company-brain). MIT licensed.
