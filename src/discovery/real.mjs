// The real discovery check: `claude -p` is asked to call its own ToolSearch once per query, against the MCP server
// under test, with Claude Code's built-in tools competing for the same slots (the model above cannot see those).
// Exit codes: 0 fine, 1 a query in the baseline is lost, 2 could not measure (no `claude`, no network, no key).
//
// --if-changed skips the run when what the search reads (each tool's name, description, search hint and alwaysLoad,
// plus the queries and the baseline) has the same fingerprint as the last good run in this checkout. That keeps a
// pre-push hook from paying for a run on every push that does not touch the tools.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXIT } from '../args.mjs';
import { claudeAvailable, writeMcpConfig, isolationArgs, runClaude } from '../claude.mjs';
import { serverSpec } from '../mcp/server-spec.mjs';
import { positionOf, marker } from './evaluate.mjs';
import { readJsonl } from '../jsonl.mjs';
import { isAlwaysLoaded } from './scorer.mjs';
import { parseToolSearchStream, toolSearchPrompt } from './claude-stream.mjs';
import { loadTools } from './tools.mjs';
import { gate, writeFoundBaseline } from './gate.mjs';

const RUN_TIMEOUT_MS = 600e3;

export function fingerprint(tools, ...files) {
  const seen = tools.map((t) => [t.name, t.description, t._meta?.['anthropic/searchHint'] ?? '', isAlwaysLoaded(t)]);
  const contents = files.map((f) => (existsSync(f) ? readFileSync(f, 'utf8') : ''));
  return createHash('sha256').update(JSON.stringify([seen, contents])).digest('hex').slice(0, 16);
}

function cachePath(root) {
  try { return join(execFileSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: root, encoding: 'utf8' }).trim(), 'ohc-discovery-real.json'); } catch { return null; }
}

const cachedFingerprint = (path) => (path && existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).fingerprint : null);

async function onePass(queries, { config, mcpConfig, dir, model }) {
  const args = ['-p', toolSearchPrompt(queries), ...isolationArgs(mcpConfig), '--output-format', 'stream-json', '--verbose', '--model', model];
  const r = await runClaude(args, { cwd: dir, timeoutMs: RUN_TIMEOUT_MS, env: { ENABLE_TOOL_SEARCH: 'true' } });
  if (r.code !== 0) return { error: (r.stderr || r.stdout).slice(-300) };
  const byQuery = parseToolSearchStream(r.stdout, config.server.name);
  const missing = queries.filter((c) => !byQuery.has(c.q)).map((c) => c.q);
  return missing.length ? { error: `Claude did not run ${missing.length} searches: ${missing.slice(0, 3).join(' | ')}` } : { byQuery };
}

async function measureWithClaude(queries, ctx, out) {
  let pass = await onePass(queries, ctx);
  if (pass.error) { out.error(`discovery --real: ${pass.error}; retrying once`); pass = await onePass(queries, ctx); }
  return pass;
}

export function scoreReal(queries, byQuery, tools) {
  const alwaysLoaded = new Set(tools.filter(isAlwaysLoaded).map((t) => t.name));
  return queries.map((query) => {
    const top = (byQuery.get(query.q) ?? []).slice(0, 5);
    return { ...query, pos: positionOf(query, top, alwaysLoaded), top };
  });
}

export async function runReal(flags, { config, out }) {
  const tools = await loadTools(config, flags.tools);
  const queriesPath = config.at(config.discovery.realQueries);
  const baselinePath = config.at(config.discovery.realBaseline);
  const print = fingerprint(tools, queriesPath, baselinePath);
  const cache = cachePath(config.root);
  if (flags['if-changed'] && cachedFingerprint(cache) === print) { out.log('discovery --real: the tools have not changed since the last good run; Claude is not launched.'); return EXIT.ok; }
  if (!claudeAvailable()) { out.error('discovery --real: the claude CLI is not available; could not measure.'); return EXIT.notMeasured; }
  const queries = readJsonl(queriesPath);
  const dir = mkdtempSync(join(tmpdir(), 'ohc-discovery-'));
  const mcpConfig = writeMcpConfig(dir, config.server.name, serverSpec(config));
  const pass = await measureWithClaude(queries, { config, mcpConfig, dir, model: flags.model ?? config.discovery.model }, out);
  if (pass.error) { out.error(`discovery --real: could not measure: ${pass.error}`); return EXIT.notMeasured; }
  const results = scoreReal(queries, pass.byQuery, tools);
  for (const r of results) out.log(`${marker(r)} ${r.q.padEnd(36)} -> ${r.top.join(', ')}`);
  out.log(`found ${results.filter((r) => r.pos >= 0).length}/${results.length}`);
  if (flags['fix-baseline']) { writeFoundBaseline(baselinePath, results, `queries Claude Code's ToolSearch finds; fixed ${new Date().toISOString().slice(0, 10)}`); return EXIT.ok; }
  const code = gate(results, baselinePath, out);
  if (code === EXIT.ok && cache) writeFileSync(cache, `${JSON.stringify({ fingerprint: print, at: new Date().toISOString() })}\n`);
  return code;
}
