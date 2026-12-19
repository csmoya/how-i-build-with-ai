// ohc differential: the same calls, generated from a seed, sent to the MCP server as it was at a base ref and as it is
// in the working tree. Every answer and the state left behind are compared. Tests say what was thought of; this says
// whether anything else changed. Its use is a change that is supposed to keep behaviour: a refactor, a speed-up.
//
//   ohc differential [--base origin/main] [--runs 50] [--report]
//
// The base is checked out into a temporary Git worktree, so nothing in the working tree moves. The calls come from
// your adapter (`differential.calls`): export sequence(rnd) returning [{ name, arguments }], with rnd.int(min, max),
// rnd.pick(list) and rnd.bool(). Each sequence starts both servers from a copy of the same seed state.
// Exit 1 when any sequence differs (`--report` lists them and exits 0); 2 when it could not measure.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseFlags, toNumber, EXIT } from '../args.mjs';
import { withServer, textOf } from '../mcp/stdio-client.mjs';
import { serverSpec, stateEnv } from '../mcp/server-spec.mjs';

const OPTIONS = { base: { type: 'string' }, runs: { type: 'string', short: 'n' }, report: { type: 'boolean' } };
const SHOWN = 5;

// A small seeded generator (mulberry32). The seed is scrambled first: consecutive seeds would otherwise start alike.
export function random(seed) {
  let a = Math.imul(seed, 2654435761) >>> 0;
  const next = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  return { int, pick: (list) => list[int(0, list.length - 1)], bool: () => next() < 0.5 };
}

const git = (root, ...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });

// The base ref as a folder: a detached worktree, with the same path from the repository's top to the config's folder.
function checkout(config, base) {
  const top = git(config.root, 'rev-parse', '--show-toplevel').stdout?.trim();
  if (!top || git(config.root, 'rev-parse', '--verify', '--quiet', `${base}^{commit}`).status !== 0) return null;
  const dir = mkdtempSync(join(tmpdir(), 'ohc-base-'));
  if (git(top, 'worktree', 'add', '--detach', '--force', dir, base).status !== 0) return null;
  // Git answers with the real path; the config's folder may have come through a symbolic link (macOS's /var).
  return { root: join(dir, relative(realpathSync(top), realpathSync(config.root))), remove: () => { git(top, 'worktree', 'remove', '--force', dir); rmSync(dir, { recursive: true, force: true }); } };
}

async function answers(config, root, calls, seedFile, work) {
  const state = join(work, 'state.json');
  rmSync(state, { force: true });
  if (seedFile) copyFileSync(seedFile, state);
  const said = await withServer(serverSpec({ ...config, root }, stateEnv(config, state)), async (client) => {
    const out = [];
    for (const call of calls) out.push(await client.callTool(call.name, call.arguments).then(textOf, (e) => `(protocol error) ${e.message}`));
    return out;
  });
  return { said, state: existsSync(state) ? readFileSync(state, 'utf8') : '' };
}

const one = (text) => text.replace(/\s+/g, ' ').slice(0, 300);

function compare(seed, calls, base, now) {
  const at = calls.findIndex((_, i) => base.said[i] !== now.said[i]);
  if (at >= 0) return [`seed ${seed}, call ${at + 1}: ${calls[at].name} ${JSON.stringify(calls[at].arguments)}`, `  base: ${one(base.said[at])}`, `  now:  ${one(now.said[at])}`];
  return base.state === now.state ? null : [`seed ${seed}: every answer is the same and the state left behind differs`, `  calls: ${calls.map((c) => c.name).join(', ')}`];
}

// Runs every sequence against both folders and returns the sequences that differ.
async function measure(config, d, oldRoot, runs, work) {
  const { sequence } = await import(pathToFileURL(resolve(config.root, d.calls)).href);
  const seedFile = d.seed ?? config.scenarios?.seed;
  const seedPath = seedFile ? resolve(config.root, seedFile) : null;
  const differences = [];
  let total = 0;
  for (let seed = 1; seed <= runs; seed++) {
    const calls = sequence(random(seed));
    total += calls.length;
    const found = compare(seed, calls, await answers(config, oldRoot, calls, seedPath, work), await answers(config, config.root, calls, seedPath, work));
    if (found) differences.push(found);
  }
  return { differences, total };
}

function say(out, { differences, total }, runs, base) {
  out.log(`Differential · ${runs} sequences · ${total} calls · ${differences.length} differ from ${base}`);
  for (const lines of differences.slice(0, SHOWN)) for (const l of lines) out.log(l);
  if (differences.length > SHOWN) out.log(`… and ${differences.length - SHOWN} more sequences`);
}

const NOT_KEPT = 'A difference is not a failure by itself: it is behaviour that changed. If the change was meant to keep behaviour, it did not.';

export async function run(argv, { config, out }) {
  const { flags } = parseFlags(argv, OPTIONS);
  const d = { ...config.differential };
  const base = flags.base ?? d.base ?? 'origin/main';
  if (!d.calls) { out.error('differential: no adapter (differential.calls in harness.config.json); could not measure.'); return EXIT.notMeasured; }
  const old = checkout(config, base);
  if (!old) { out.error(`differential: cannot check out ${base}; could not measure.`); return EXIT.notMeasured; }
  const work = mkdtempSync(join(tmpdir(), 'ohc-diff-'));
  try {
    const runs = toNumber(flags.runs, d.runs ?? 50);
    const measured = await measure(config, d, old.root, runs, work);
    say(out, measured, runs, base);
    if (!measured.differences.length || flags.report) return EXIT.ok;
    out.error(NOT_KEPT);
    return EXIT.failed;
  } finally {
    old.remove();
    rmSync(work, { recursive: true, force: true });
  }
}
