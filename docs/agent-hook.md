# Optional agent hook

[README](../README.md#when-each-check-runs) · [Reference](reference.md)

**Status: a proposal in trial. Opt-in, off by default, and not wired into anything in this repository.**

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
its discovery queries and its baseline, and `agentHook.gate` is `discovery`. Listing them does not turn anything on.

## How to try it

Nothing here installs it or touches your personal settings. To try it on your own checkout:

1. Copy the `hooks` block from [`agent-hook.settings.example.json`](agent-hook.settings.example.json) into the
   project's `.claude/settings.local.json` (personal and not committed) or `.claude/settings.json` (shared with
   everyone who opens the project).
2. Edit `example/src/tools.mjs` with the agent so that a discovery query is lost, and watch the agent receive the loss.
3. To turn it off for a session, start the agent with `OHC_AGENT_HOOK=off`. To remove it, delete the block.

## What is tested, and what is pending

[`test/agent-hook.test.js`](../test/agent-hook.test.js) feeds the hook the JSON a Claude Code `PostToolUse` hook
receives on stdin (`cwd`, `tool_name`, `tool_input.file_path`) and checks every row of the table above, including
[`bin/agent-hook.mjs`](../bin/agent-hook.mjs) run as a process on this repository.

Pending: the integration has not been checked against a live Claude Code session, because that needs an agent run
this change does not make. What is unverified is the wiring (the matcher, the `$CLAUDE_PROJECT_DIR` path, and that
exit code 2 on `PostToolUse` puts stderr in front of the model in the Claude Code version you use), not the script.
If the wiring does not behave that way, the script is still usable from any other agent's hook system that passes the
edited path on stdin.

## Phase and condition for removing it

- **Phase.** Trial, proposed through January 2027, used only by whoever opts in.
- **Remove it if** during the trial it never reports a failure that the pre-push hook would not have reported on the
  same change anyway, or if it ever blocks an edit that was correct. Either way the pre-push hook and CI keep the
  guarantee, so removing it loses nothing but speed.
- **Keep it if** it catches at least one loss early enough that the agent fixes it in the same session. Then the next
  step would be documenting it as a supported integration, still opt-in.
