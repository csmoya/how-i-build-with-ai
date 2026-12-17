# Optional agent hook

[README](../README.md#when-each-check-runs) · [Reference](reference.md)

**Status: in trial, wired into this repository for Claude Code and Codex. `OHC_AGENT_HOOK=off` turns it off.**

## What it does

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
| Claude Code | [`.claude/settings.json`](../.claude/settings.json), a `PostToolUse` hook on `Edit`, `Write` and `MultiEdit` | Nothing to do |
| Codex | [`.codex/hooks.json`](../.codex/hooks.json), a `PostToolUse` hook on every tool; the script ignores edits to files nobody watches | Codex runs a project hook only after you trust it: open `codex` in the repository and accept the hook once |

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
    ]
  }
}
```

`watch` takes files, folders ending in `/` and globs with `*` and `**`. `gate` is one of this package's fast gates, a list of them, or
`null`; `commands` are your own checks, run from the config's folder. Keep them to seconds: the agent waits for them
after every edit. A failing command hands the last 40 lines of its output back to the agent.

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

**Not checked live with Codex.** Codex 0.165 does run project hooks, but only trusted ones, and this check did not
trust the hook for you. Two things are therefore unverified: the exact JSON Codex sends after a patch (the script
looks for patch headers in any string of `tool_input`, whatever the field is called), and that exit code 2 puts stderr
in front of the model. Also, if Codex changes a watched file through the shell (`sed`, a script) instead of a patch,
the hook does not see it; the pre-push hook still does.

## Phase and condition for removing it

- **Phase.** Trial, proposed through January 2027, used only by whoever opts in.
- **Remove it if** during the trial it never reports a failure that the pre-push hook would not have reported on the
  same change anyway, or if it ever blocks an edit that was correct. Either way the pre-push hook and CI keep the
  guarantee, so removing it loses nothing but speed.
- **Keep it if** it catches at least one loss early enough that the agent fixes it in the same session. Then the next
  step would be documenting it as a supported integration, still opt-in.
