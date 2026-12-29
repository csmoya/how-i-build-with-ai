// The reviewer itself: the local Claude Code CLI, started with nothing of the session that wrote the change. It may
// read and search the repository and nothing else, and that limit does not depend on the repository it reads: the
// project's own settings and MCP servers are not loaded (a change under review could add them), only three built-in
// tools exist for it, and hooks and slash commands are off. The change goes in on stdin, so
// its size is not bound by the length of a command line.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

// Codex as the reviewer: read-only sandbox in the repository, nothing kept between runs, and no project execution
// rules. Like the Claude reviewer it gets the change on stdin; its answer is the last message, written to a file.
export const codexBin = () => process.env.OHC_CODEX_BIN || 'codex';
/** @param {{ model?: string | null, root: string, outFile: string }} options */
export const CODEX_REVIEWER_ARGS = ({ model, root, outFile }) => ['exec', '-s', 'read-only', '--ephemeral', '--ignore-rules', '--skip-git-repo-check',
  '-C', root, ...(model ? ['-m', model] : []), '-o', outFile, '-'];

/** @param {{ root: string, model?: string | null, timeoutMs: number }} options */
export const codexReviewer = ({ root, model = null, timeoutMs }) => {
  /** @type {((prompt: string, meta?: any) => Promise<string | null>) & { lastError?: string }} */
  const ask = (prompt, meta = {}) => new Promise((resolve) => {
    const dir = mkdtempSync(join(tmpdir(), 'ohc-review-codex-'));
    const outFile = join(dir, 'answer.md');
    const child = spawn(codexBin(), CODEX_REVIEWER_ARGS({ model, root: meta.root ?? root, outFile }), { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    const done = (text) => { clearTimeout(timer); rmSync(dir, { recursive: true, force: true }); resolve(text); };
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => { ask.lastError = String(e.message); done(null); });
    child.on('close', (code) => {
      let text = null;
      try { text = readFileSync(outFile, 'utf8'); } catch { /* no answer written */ }
      if (code !== 0 || !text) ask.lastError = stderr.trim().slice(-500) || `exit ${code}`;
      done(code === 0 && text ? text : null);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
  return ask;
};

// The reviewer for one CLI. Its model is the one named, or for Codex the one in your Codex config.
/** @param {{ cli: string, model?: string | null, root: string, timeoutMs: number, spent?: { usd: number } }} options */
export const reviewerFor = ({ cli, model, root, timeoutMs, spent }) => (cli === 'codex'
  ? codexReviewer({ root, model, timeoutMs })
  : claudeReviewer({ root, model: model || 'sonnet', timeoutMs, spent }));
