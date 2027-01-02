# Install it in a project: for the coding agent

This page is written for the agent. Give it to Claude Code or Codex in the project where you want the checks:
"Follow INSTALL.md from github.com/csmoya/how-i-build-with-ai". Each step says what to run, what to check and where
to stop and ask the person.

## 0. Look before installing

Run these from the project root and tell the person what they say:

```bash
node --version   # needs 22 or later
git rev-parse --show-toplevel
npx -y -p github:csmoya/how-i-build-with-ai#v0.5.1 ohc only-here
npx -y -p github:csmoya/how-i-build-with-ai#v0.5.1 ohc complexity
```

`only-here` lists work that exists only on this computer. If it lists anything, say so before you change a file.

## 1. Install the package

```bash
npm install -D github:csmoya/how-i-build-with-ai#v0.5.1
```

This changes `package.json` and the lockfile. Ask first if the project has rules about new dependencies.

## 2. Write `harness.config.json`

Start small. Every key you leave out takes its default from `src/config.mjs`:

```json
{
  "sources": ["src"],
  "tests": ["test/*.test.js"],
  "agentHook": {
    "watch": [],
    "gate": null,
    "protect": ["harness.config.json", ".claude/settings.json", ".codex/hooks.json", "harness/*baseline.json"],
    "onStop": ["npm test --silent"],
    "closure": true
  },
  "checks": {
    "run": { "tests": "npm test --silent", "complexity": "npx ohc complexity", "crap": "npx ohc crap --ratchet" }
  }
}
```

Put the project's real source and test folders in `sources` and `tests`. In `protect`, add the tests the person
agreed on (acceptance tests, end-to-end journeys): ask them which. Do not guess. `checks.run` is what `ohc checks`
runs for the table at the end: put the project's own commands there.

## 3. Baselines: the person runs them

`ohc complexity` and `ohc crap --ratchet` compare against a baseline of today's state. **You do not write it.** Tell
the person to run:

```bash
npx ohc complexity --fix-baseline
npx ohc crap --fix-baseline
```

and wait. From then on nothing may get worse.

## 4. Wire the agent hook

Claude Code, in `.claude/settings.json` (merge with what is there; do not replace it):

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/node_modules/how-i-build-with-ai/bin/agent-hook.mjs\"", "timeout": 30 }] }],
    "PreToolUse": [{ "matcher": "", "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/node_modules/how-i-build-with-ai/bin/agent-hook.mjs\"", "timeout": 30 }] }],
    "PostToolUse": [{ "matcher": "Edit|Write|MultiEdit", "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/node_modules/how-i-build-with-ai/bin/agent-hook.mjs\"", "timeout": 30 }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/node_modules/how-i-build-with-ai/bin/agent-hook.mjs\"", "timeout": 120 }] }]
  },
  "permissions": { "deny": ["Bash(git push --no-verify*)", "Bash(git push * --no-verify*)"] }
}
```

Codex, in `.codex/hooks.json`: the same four events, with
`node "$(git rev-parse --show-toplevel)/node_modules/how-i-build-with-ai/bin/agent-hook.mjs" --agent codex`. Codex
asks the person to trust the hooks: tell them.

The hook takes effect in the next session. Changing these files is a change to the protection itself, so show the
person the diff.

## 5. A pre-push hook

Write `.githooks/pre-push` with the checks the project can run in under a minute, for example:

```sh
#!/bin/sh
set -e
npx ohc untouched -- npm test --silent
npx ohc complexity
npx ohc crap --ratchet
npx ohc english
```

Then `chmod +x .githooks/pre-push` and ask the person to run `git config core.hooksPath .githooks`. The full template
is [`.githooks/pre-push`](.githooks/pre-push) in this repository.

## 6. Check it works, and hand over

```bash
npx ohc checks
```

The first run writes `reports/` and may ask to run it again: do. Paste its table as printed, `NOT RUN` rows included. Then tell the person what is left for them: the baselines, the
`hooksPath`, trusting the hooks in Codex, and which tests to protect. Commit only with their yes; push only with their
yes.

## What not to do

- Do not run `--fix-baseline` or `--write-baseline`.
- Do not add `--no-verify` to a push, and do not remove the deny rule.
- Do not copy `src/` into the project: the package keeps the code, the project keeps its config.
