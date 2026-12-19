// The reviewer itself: the local Claude Code CLI, started with nothing of the session that wrote the change. It may
// read and search the repository and nothing else; hooks and slash commands are off. The change goes in on stdin, so
// its size is not bound by the length of a command line.
import { spawn } from 'node:child_process';
import { claudeBin } from '../claude.mjs';
import { parseClaudeResult } from '../scenarios/runner.mjs';

const ARGS = (model) => ['-p', '--model', model, '--output-format', 'json', '--allowedTools', 'Read,Grep,Glob',
  '--settings', JSON.stringify({ disableAllHooks: true }), '--disable-slash-commands'];

/** @param {{ root: string, model: string, timeoutMs: number, spent?: { usd: number } }} options */
export const claudeReviewer = ({ root, model, timeoutMs, spent = { usd: 0 } }) => (prompt, meta = {}) => new Promise((resolve) => {
  const child = spawn(claudeBin(), ARGS(model), { cwd: meta.root ?? root, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
  const done = (text) => { clearTimeout(timer); resolve(text); };
  child.stdout.on('data', (d) => { stdout += d; });
  child.on('error', () => done(null));
  child.on('close', (code) => {
    const r = parseClaudeResult({ stdout, stderr: '', code });
    spent.usd += r.cost;
    done(r.error ? null : r.text);
  });
  child.stdin.on('error', () => {});
  child.stdin.end(prompt);
});
