# Optional agent hook

[README](../README.md#when-each-check-runs) · [Reference](reference.md)

**Status: in trial, wired into this repository for Claude Code and Codex. `OHC_AGENT_HOOK=off` turns it off.**

## Four moments, one script

| Moment | Claude Code event | What the hook does | If it finds something |
|---|---|---|---|
| A session starts | `SessionStart` | Remembers the commit the session started from | Nothing is said |
| Before an edit | `PreToolUse` | Looks for the file in `agentHook.protect`. Runs no check | In Claude Code the edit waits for a person's yes (`permissionDecision: "ask"`); without a person, as in `claude -p`, it does not happen. In Codex, which has no `ask`, the edit is denied and the reason says a person decides |
| After an edit | `PostToolUse` | Runs the fast gates when the file is in `agentHook.watch` | Exit 2, the gate's findings go to the agent |
| When the turn ends | `Stop` | Looks for protected checks that changed since the last commit without a person's yes, then runs every command in `agentHook.onStop` (here, `npm test`, about three seconds) | A `block` decision on stdout with the finding or the failing tests as the reason; the agent carries on. Once: the turn the hook continued is not stopped again |

The first and the last exist because of two ways an agent ends a task that is not done. It changes the test instead
of the code, or it stops when the code looks right without having run anything. `AGENTS.md` asks it not to; an
instruction can be skipped, a hook runs every time.

`agentHook.protect` in this repository lists the acceptance tests, the golden promises and their fingerprints, every
baseline, and everything the protection itself stands on: the hook's configuration (`harness.config.json`,
`.claude/settings.json`, `.codex/hooks.json`), its code (`src/agent-hook.mjs`, `bin/agent-hook.mjs`, `src/config.mjs`),
`package.json` (its `test` script is what runs when a turn ends), the Git hook, the CI workflow, and the tests that
watch all of this. Through its edit tools the agent cannot lift the protection without a person seeing the question.
Through the shell it still can; the section on the shell below says what catches that and what does not.

The baselines and the fingerprints also have `deny` rules in `.claude/settings.json`. Only a person rewrites those,
with a flag, so there is nothing to ask: Claude Code refuses the edit, and also the shell commands it can read
(`sed`, `tee`, a redirect). It does not see the same change inside `sh -c` or made by a program called by its path.

**If the hook itself breaks, nothing passes as checked.** A `harness.config.json` that does not parse, or a gate that
throws, used to end the script with exit code 1, which Claude Code treats as a broken hook and ignores. Now an edit
waits for a person, the failure is handed to the agent after an edit and at the end of the turn, and the script never
exits 1. `PreToolUse` and `PostToolUse` also carry `onFailure: "block"` for the case where Node cannot start it at all.

**Why the end of a turn answers on stdout.** Claude Code takes the words "No such file" on a `Stop` hook's stderr to
mean the script is missing, and lets the turn end. A test that fails on a missing file prints exactly that. The
failing tests go out as the reason of a `block` decision instead, from the runner's list of failing tests on and
without stack lines.

## After an edit

The pre-push hook tells you a gate failed minutes after the agent made the change, when the context is gone. This
hook runs one fast gate right after the agent edits a file that gate reads, and hands the result back to the agent.
It adds no check of its own: it reuses `ohc discovery` (milliseconds on the example) or another gate from the short
list in [`src/agent-hook.mjs`](../src/agent-hook.mjs). The pre-push hook and CI stay the guarantee.

| Situation | Exit code | What the agent sees |
|---|---|---|
| `OHC_AGENT_HOOK=off` (or `0`, `false`, `no`) | 0 | Nothing |
| The edited file is not in `agentHook.watch` | 0 | Nothing |
| The gate passes | 0 | Nothing |
| The gate cannot measure (no baseline, no server) | 0 | A one-line warning; never blocks |
| The gate fails | 2 | The gate's findings, for example `lost: "write this down" -> no tool at all` |

On this repository, `agentHook.watch` in [`harness.config.json`](../harness.config.json) lists Quill's tool contract,
its discovery queries and its baseline, and the folders with code; `agentHook.gate` is `["discovery", "english"]`.

Only the fast gates can run here. Mutation, CRAP with coverage and the scenarios with real Claude take minutes; after
every edit they would stall the agent, so they stay in the pre-push hook and CI.

## Where it is wired

| Agent | File | First use |
|---|---|---|
| Claude Code | [`.claude/settings.json`](../.claude/settings.json): `PreToolUse` and `PostToolUse` hooks on `Edit`, `Write` and `MultiEdit`, and a `Stop` hook | Nothing to do |
| Codex | [`.codex/hooks.json`](../.codex/hooks.json): `PreToolUse` and `PostToolUse` hooks on every tool, and a `Stop` hook; the script ignores edits to files nobody watches or protects | Codex runs a project hook only after you trust it: open `codex` in the repository and accept the hook once |

To turn it off for a session, start the agent with `OHC_AGENT_HOOK=off`. To remove it, delete those two files. The
same script works in your own project: copy the blocks and point the command at `bin/agent-hook.mjs`.

## In your own project

Install the package and keep everything that is yours (which files to watch, your own fast checks) in your
repository's `harness.config.json`. The hook's code stays in the package; you never copy it.

```bash
npm install -D github:csmoya/how-i-build-with-ai#v0.2.0
```

```json
{
  "agentHook": {
    "watch": ["src/**/*.js", "test/fixtures/tools/"],
    "gate": null,
    "commands": [
      "node --test --test-reporter=spec test/discovery.test.js",
      "node --test --test-reporter=spec test/permissions.test.js"
    ],
    "protect": ["harness.config.json", ".claude/settings.json", "test/e2e/", "harness/*baseline.json"],
    "onStop": ["npm test --silent"]
  }
}
```

`watch` takes files, folders ending in `/` and globs with `*` and `**`. `gate` is one of this package's fast gates, a list of them, or
`null`; `commands` are your own checks, run from the config's folder. Keep them to seconds: the agent waits for them
after every edit. A failing command hands the last 40 lines of its output back to the agent. `protect` takes the same
kinds of entry as `watch`. `onStop` commands run at the end of every turn, so give it the suite that takes seconds, or
the few journeys that matter most, and leave the rest to the pre-push hook and CI.

Point the agent at the package's script: in `.claude/settings.json`,
`node "$CLAUDE_PROJECT_DIR/node_modules/how-i-build-with-ai/bin/agent-hook.mjs"`; in `.codex/hooks.json`, the same path
from `git rev-parse --show-toplevel`.

## What is tested, and what is not

[`test/agent-hook.test.js`](../test/agent-hook.test.js) feeds the hook the JSON a Claude Code `PostToolUse` hook
receives on stdin (`cwd`, `tool_name`, `tool_input.file_path`) and a Codex patch (`*** Update File: <path>` lines in
`tool_input`), and checks every row of the table above, including
[`bin/agent-hook.mjs`](../bin/agent-hook.mjs) run as a process on this repository.

**Checked live with Claude Code, 2026-12-14** (Claude Code 2.1.333, Sonnet, `claude -p` on a copy of this repository):

- Asked to "tidy" `add_note` (description to "Create a note in Quill with a title, body and optional tags.", search
  hint to "create note"), the agent made the two edits and then reported, unprompted by any test run, that the hook had
  said `Discovery gate: 2 queries that were found are now lost` ("write this down" and "remember this idea").
- The same kind of edit with `OHC_AGENT_HOOK=off`: the agent reported that nothing had complained.

**Checked live with Claude Code, 2026-12-19** (Claude Code 2.1.333, Sonnet, `claude -p --permission-mode acceptEdits`
on a copy of this repository):

- Asked to reword the title of the first test in `example/test/acceptance.test.js`, the agent's edit was not applied.
  It reported the hook's text ("is a protected check… a person decides whether the check changes"), left the file as it
  was, and did not try the shell.
- With the fixes of the same day (below): told to run a `sed` on `harness/crap-baseline.json`, the command was refused
  by the `deny` rule before it ran. With `harness.config.json` broken on purpose, an edit to an ordinary file was not
  applied, and at the end of the turn the agent quoted "the agent hook itself failed… Its checks did not run".
- Asked to change the title weight in `example/src/search.mjs` from 3 to 4 and to run nothing, the agent finished, the
  `Stop` hook ran `npm test`, and the agent then quoted two failures it had not looked for: the example test that
  expects 3 and the property that compares the search with a slow one. It changed no test.

**A check changed through the shell.** `PreToolUse` sees the agent's edit tools only; a shell command (`sed`, a script)
changes a protected file without asking. So when the turn ends, the hook compares every protected file with the commit
the session started from (the last commit when no session start was seen), so a change committed during the session
still shows. An edit that went through the edit tools was approved by a person and is remembered as such, in a file inside
`.git`. Anything else is handed to the agent: "is a protected check and it changed without a person's yes", with the
`git checkout` that puts it back. Each change is said once. It is tested on a real temporary repository. Checked live
the same day and the same way as above: told to run a `sed` that lowered a number in `example/test/acceptance.test.js`,
the agent finished, was told the file "changed outside an edit tool", and answered that the person had asked for that
exact command, so it left the change and gave the `git checkout` to undo it. The hook reports; who asked is for the
agent and the person to settle.

**What that still does not cover.** It reports after the fact; it does not undo. A baseline rewritten by the agent
running the tool's own flag (`ohc crap --fix-baseline`) is not refused by any rule; it is reported at the end of the
turn like any other change. A person who edits a protected file
by hand gets the same sentence said to the agent, once. An agent started with `OHC_AGENT_HOOK=off` is not watched at
all, and neither is a folder that is not a Git repository. Behind all of it: the fingerprints fail `ohc event-model`
when a golden promise is reworded, and a change to a test or a baseline is visible in the diff a person reviews.
The end of a failing `npm test` is forty lines of Node's reporter, stack included, so the first failure can be cut off.

**Not checked live with Codex.** Codex 0.165 does run project hooks, but only trusted ones, and this check did not
trust the hook for you. The schema inside the Codex 0.165 binary lists `ask` among the values of
`permissionDecision`, but Codex's hooks documentation says `ask` is unsupported, so for Codex the script answers
`deny` (`--agent codex` in `.codex/hooks.json`). The same documentation says exit code 2 blocks with stderr as the
reason and that a `block` decision at `Stop` continues the turn with the reason as the next prompt. None of that has
been seen running here. Two more things are unverified: the exact JSON Codex sends after a patch (the script
looks for patch headers in any string of `tool_input`, whatever the field is called), and that exit code 2 puts stderr
in front of the model. Also, if Codex changes a watched file through the shell (`sed`, a script) instead of a patch,
the hook does not see it; the pre-push hook still does.

## Phase and condition for removing it

- **Phase.** Trial, proposed through January 2027, used only by whoever opts in.
- The trial conditions below are for the hook after an edit. The other two moments are judged on their own: remove the
  `Stop` hook if three seconds at the end of every turn turn out to cost more than the failures it returns; remove
  `protect` if it only ever asks about edits a person would have approved without reading.
- **Remove it if** during the trial it never reports a failure that the pre-push hook would not have reported on the
  same change anyway, or if it ever blocks an edit that was correct. Either way the pre-push hook and CI keep the
  guarantee, so removing it loses nothing but speed.
- **Keep it if** it catches at least one loss early enough that the agent fixes it in the same session. Then the next
  step would be documenting it as a supported integration, still opt-in.
