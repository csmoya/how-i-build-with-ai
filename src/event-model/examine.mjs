// The source-blind examiner. For each golden promise, a coding agent (Claude Code or Codex, the one you already program
// with, run locally) writes a check from the promise and the public tool contract alone: no source, no existing case,
// no reviews. The harness then runs that check against the real server through the project's adapter. When the blind
// check fails, either the code breaks the promise or the contract does not say enough to keep it: both are findings.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const contractOf = (tools) => tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }));

export function examinerPrompt(spec, tools) {
  return [
    'You are a source-blind examiner. You have never seen the code of this server, and you must not guess its internals.',
    'Write one check, in JavaScript, of the promise below, using only the public tool contract.',
    '',
    `Promise ${spec.id}:`,
    `  Given ${spec.given}`,
    `  When ${spec.when}`,
    `  Then ${spec.then}`,
    '',
    'Tool contract (what a client sees in tools/list):',
    JSON.stringify(contractOf(tools), null, 1),
    '',
    'Your code is the body of: async function check(tool, assert) { ... }',
    '- `tool(name, args)` calls a tool on a fresh, empty server and resolves to its result: { content: [{ type, text }], structuredContent?, isError? }.',
    '- `assert` is node:assert/strict.',
    'Build the "given" with tool calls, do the "when", and assert the "then" as a user of the tools would observe it.',
    'Assert what the promise says and no more. Answer with one ```js block and nothing else.',
  ].join('\n');
}

export function extractCode(answer) {
  const m = /```(?:js|javascript)?\n([\s\S]*?)```/.exec(answer || '');
  return m ? m[1].trim() : null;
}

// The agent runs in an empty directory with no tools to read anything: the prompt is all it gets.
export function agentCommand(examiner, prompt, outFile) {
  const model = examiner.model ? ['--model', examiner.model] : [];
  if (examiner.cli === 'codex') {
    return { bin: process.env.OHC_CODEX_BIN || 'codex', args: ['exec', '-s', 'read-only', '--skip-git-repo-check', ...(examiner.model ? ['-m', examiner.model] : []), '-o', outFile, '-'], input: prompt, readOut: true };
  }
  return { bin: process.env.OHC_CLAUDE_BIN || 'claude', input: prompt, readOut: false,
    args: ['-p', '--output-format', 'text', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--settings', JSON.stringify({ disableAllHooks: true }),
      '--disable-slash-commands', '--disallowedTools', 'Bash,Read,Edit,Write,Glob,Grep,WebFetch,WebSearch,NotebookEdit,Task', ...model] };
}

export function askAgent(examiner, prompt) {
  const dir = mkdtempSync(join(tmpdir(), 'ohc-examiner-'));
  const outFile = join(dir, 'answer.md');
  const cmd = agentCommand(examiner, prompt, outFile);
  const r = spawnSync(cmd.bin, cmd.args, { cwd: dir, input: cmd.input, encoding: 'utf8', timeout: (examiner.timeoutSeconds || 300) * 1000 });
  if (r.error || r.status !== 0) return { error: String(r.error || r.stderr || `exit ${r.status}`).slice(-500) };
  return { answer: cmd.readOut ? readFileSync(outFile, 'utf8') : r.stdout };
}

// Runs a blind check in its own node process, against a fresh server from the adapter.
export function runBlindCheck({ adapter, code, timeoutMs = 30000 }) {
  const dir = mkdtempSync(join(tmpdir(), 'ohc-blind-'));
  const file = join(dir, 'check.mjs');
  writeFileSync(file, [
    "import assert from 'node:assert/strict';",
    `import { fresh } from ${JSON.stringify(pathToFileURL(adapter).href)};`,
    'const ctx = await fresh();',
    'const tool = async (name, args = {}) => ctx.tool(name, args);',
    `await (async function check(tool, assert) {\n${code}\n})(tool, assert);`,
  ].join('\n'));
  const r = spawnSync(process.execPath, [file], { encoding: 'utf8', timeout: timeoutMs });
  return { holds: r.status === 0, file, detail: (r.stderr || '').split('\n').filter((l) => l.trim() && !/node:internal|triggerUncaughtException|^\s*\^\s*$/.test(l)).slice(0, 4).join('\n') };
}

// examine one promise: ask, extract, run. `ask` is injectable so the plumbing is tested without an agent.
export function examineSpec(spec, { tools, adapter, ask }) {
  const reply = ask(examinerPrompt(spec, tools));
  if (reply.error) return { id: spec.id, verdict: 'not-examined', detail: reply.error };
  const code = extractCode(reply.answer);
  if (!code) return { id: spec.id, verdict: 'not-examined', detail: 'the agent did not answer with a ```js block' };
  const run = runBlindCheck({ adapter, code });
  return { id: spec.id, verdict: run.holds ? 'holds' : 'broken', code, detail: run.detail, file: run.file };
}
