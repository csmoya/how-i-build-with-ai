// The reviewer itself: the local Claude Code CLI, started with nothing of the session that wrote the change. It may
// read and search the repository and nothing else, and that limit does not depend on the repository it reads: the
// project's own settings and MCP servers are not loaded (a change under review could add them), only three built-in
// tools exist for it, and hooks and slash commands are off. The change goes in on stdin, so
// its size is not bound by the length of a command line.
import { spawn } from 'node:child_process';
import { claudeBin } from '../claude.mjs';
import { parseClaudeResult } from '../scenarios/runner.mjs';

export const REVIEWER_ARGS = (model) => ['-p', '--model', model, '--output-format', 'json', '--tools', 'Read,Grep,Glob', '--allowedTools', 'Read,Grep,Glob',
  '--setting-sources', 'user', '--strict-mcp-config', '--permission-mode', 'default', '--settings', JSON.stringify({ disableAllHooks: true }), '--disable-slash-commands'];

// The reviewer keeps the last error the CLI gave (`ask.lastError`), so "could not measure" can say why.
/** @param {{ root: string, model: string, timeoutMs: number, spent?: { usd: number } }} options */
export const claudeReviewer = ({ root, model, timeoutMs, spent = { usd: 0 } }) => {
  /** @type {((prompt: string, meta?: any) => Promise<string | null>) & { lastError?: string }} */
  const ask = (prompt, meta = {}) => new Promise((resolve) => {
  const child = spawn(claudeBin(), REVIEWER_ARGS(model), { cwd: meta.root ?? root, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
  const done = (text) => { clearTimeout(timer); resolve(text); };
  child.stdout.on('data', (d) => { stdout += d; });
  child.on('error', () => done(null));
  child.on('close', (code) => {
    const r = parseClaudeResult({ stdout, stderr: '', code });
    spent.usd += r.cost;
    if (r.error) ask.lastError = r.error;
    done(r.error ? null : r.text);
  });
  child.stdin.on('error', () => {});
  child.stdin.end(prompt);
  });
  return ask;
};
