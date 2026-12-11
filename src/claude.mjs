// Running the real Claude Code CLI in isolation: only the MCP server under test (--strict-mcp-config), no hooks, no
// slash commands or local skills, in an empty directory with no CLAUDE.md. OHC_CLAUDE_BIN points at another binary
// (the tests use a scripted fake, so the plumbing is tested without an API key).
import { spawn, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const claudeBin = () => process.env.OHC_CLAUDE_BIN || 'claude';

export function claudeAvailable() {
  const r = spawnSync(claudeBin(), ['--version'], { encoding: 'utf8', timeout: 20000 });
  return !r.error && r.status === 0;
}

export function writeMcpConfig(dir, serverName, spec) {
  const path = join(dir, 'mcp.json');
  writeFileSync(path, JSON.stringify({ mcpServers: { [serverName]: { type: 'stdio', command: spec.command, args: spec.args, env: spec.env } } }));
  return path;
}

export const isolationArgs = (mcpConfigPath) => ['--strict-mcp-config', '--mcp-config', mcpConfigPath,
  '--settings', JSON.stringify({ disableAllHooks: true }), '--disable-slash-commands'];

export function runClaude(args, { cwd, timeoutMs, env = {} }) {
  return new Promise((resolve) => {
    const child = spawn(claudeBin(), args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (error) => { clearTimeout(timer); resolve({ code: null, stdout, stderr: String(error) }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}
