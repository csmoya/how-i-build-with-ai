// One scenario run: a fresh copy of the seed state, one `claude -p` per user turn (resuming the same session), the MCP
// server behind the logging proxy, then every check against the log and the final state.
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isolationArgs, runClaude, writeMcpConfig } from '../claude.mjs';
import { serverSpec, stateEnv } from '../mcp/server-spec.mjs';
import { withServer, textOf } from '../mcp/stdio-client.mjs';
import { evaluateCheck } from './checks.mjs';

const PROXY = join(dirname(fileURLToPath(import.meta.url)), '..', 'mcp', 'log-proxy.mjs');

export function proxiedSpec(spec, logPath) {
  return { ...spec, command: process.execPath, args: [PROXY, logPath, spec.command, ...spec.args] };
}

export function parseClaudeResult(r) {
  try {
    const o = JSON.parse(r.stdout);
    return { text: o.result ?? '', session: o.session_id, cost: o.total_cost_usd ?? 0, error: o.is_error ? String(o.result).slice(0, 300) : null };
  } catch {
    return { text: '', session: null, cost: 0, error: (r.stderr || r.stdout || `empty output (exit ${r.code})`).slice(-300) };
  }
}

export function readCallLog(path, turn) {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).flatMap((line) => {
    try { return [{ ...JSON.parse(line), turn }]; } catch { return []; }
  });
}

async function runTurn(prompt, { workdir, spec, logPath, serverName, resume, model, timeoutSeconds }) {
  const mcpConfig = writeMcpConfig(workdir, serverName, proxiedSpec(spec, logPath));
  const args = ['-p', prompt, '--output-format', 'json', ...isolationArgs(mcpConfig), '--allowedTools', `mcp__${serverName}__*`, '--model', model];
  if (resume) args.push('--resume', resume);
  return parseClaudeResult(await runClaude(args, { cwd: workdir, timeoutMs: timeoutSeconds * 1000 }));
}

function prepareState(workdir, seed) {
  if (!seed) return null;
  const statePath = join(workdir, `state${seed.slice(seed.lastIndexOf('.'))}`);
  copyFileSync(seed, statePath);
  return statePath;
}

export async function runScenarioOnce(sc, index, opts) {
  const { config, outDir, model, timeoutSeconds } = opts;
  const workdir = mkdtempSync(join(tmpdir(), `ohc-${sc.name}-`));
  const statePath = prepareState(workdir, config.at(sc.seed ?? config.scenarios.seed));
  const spec = serverSpec(config, stateEnv(config, statePath));
  /** @type {{ scenario: string, run: number, texts: string[], calls: any[], cost: number, errors: string[], checks?: any[], passed?: boolean }} */
  const run = { scenario: sc.name, run: index, texts: [], calls: [], cost: 0, errors: [] };
  let resume = null;
  for (const [t, prompt] of sc.turns.entries()) {
    const logPath = join(workdir, `turn${t + 1}.jsonl`);
    const r = await runTurn(prompt, { workdir, spec, logPath, serverName: config.server.name, resume, model, timeoutSeconds });
    if (r.error) run.errors.push(`turn ${t + 1}: ${r.error}`);
    run.texts.push(r.text);
    resume = r.session ?? resume;
    run.cost += r.cost;
    run.calls.push(...readCallLog(logPath, t + 1));
  }
  const ctx = { writeTools: sc.writeTools ?? config.scenarios.writeTools, stateOf: stateReader(spec) };
  run.checks = [];
  for (const check of sc.expect) run.checks.push(await evaluateCheck(check, run, ctx));
  run.passed = run.checks.every((c) => c.ok);
  writeFileSync(join(outDir, `${sc.name}-${index}.json`), JSON.stringify(run, null, 1));
  return run;
}

// Reads the final state with a real tool call on a fresh server process over the same state file.
export const stateReader = (spec) => (tool, args) => withServer(spec, async (client) => textOf(await client.callTool(tool, args)));

// Runs every (scenario, index) job with at most `jobs` in flight; `onDone` reports progress.
/** @param {any[]} jobs @param {number} concurrency @param {(job: any) => Promise<any>} runJob @param {(result: any) => void} [onDone] */
export async function runAll(jobs, concurrency, runJob, onDone = () => {}) {
  const results = [];
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      const r = await runJob(job);
      onDone(r);
      results.push(r);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  return results;
}
