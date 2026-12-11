// ohc stryker-ranges: the harness checking itself. Stryker can mutate a line range ("src/a.js:40-90"), and a range
// drifts silently when code moves: the function you meant to harden is no longer the one being mutated, and the score
// stays green. This check reads `_ranges` in the Stryker config (which functions each range must contain), finds them
// with a parser and fails when one has moved out. It also checks that mutation has a floor that can fail, and that
// every test file which imports a mutated function is in the command Stryker runs.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseFlags, EXIT } from '../args.mjs';
import { listFunctions } from '../code/functions.mjs';

const parseRange = (entry) => {
  const [file, span] = entry.split(':');
  const [from, to] = span.split('-').map(Number);
  return { file, from, to };
};

export function rangeProblems(strykerConfig, root) {
  const problems = [];
  for (const entry of (strykerConfig.mutate ?? []).filter((m) => m.includes(':'))) {
    const expected = strykerConfig._ranges?.[entry];
    if (!expected?.length) { problems.push(`${entry}: missing from _ranges (which functions should this range contain?)`); continue; }
    const { file, from, to } = parseRange(entry);
    const fns = listFunctions(readFileSync(join(root, file), 'utf8'));
    for (const name of expected) problems.push(...functionProblem(fns, name, { entry, file, from, to }));
  }
  return problems;
}

function functionProblem(fns, name, { entry, file, from, to }) {
  const fn = fns.find((f) => f.name === name);
  if (!fn) return [`${file}: function ${name} no longer exists (${entry})`];
  if (fn.line >= from && fn.endLine <= to) return [];
  return [`${file}: ${name} is at ${fn.line}-${fn.endLine}, outside the mutated range ${from}-${to}. Fix the range in the Stryker config.`];
}

export function floorProblems(strykerConfig, minBreak) {
  const floor = strykerConfig.thresholds?.break;
  return typeof floor === 'number' && floor >= minBreak ? [] : [`thresholds.break is ${floor ?? 'unset'}: mutation needs a floor of at least ${minBreak} that fails the run`];
}

const commandTests = (strykerConfig) => (strykerConfig.commandRunner?.command ?? '').split(/\s+/).filter((w) => /\.test\.m?js$/.test(w));
const importsAny = (text, names) => names.filter((fn) => new RegExp(`import\\s*\\{[^}]*\\b${fn}\\b[^}]*\\}\\s*from`).test(text));

export function commandProblems(strykerConfig, root, testDirs) {
  const inCommand = commandTests(strykerConfig);
  const problems = inCommand.filter((f) => !existsSync(join(root, f))).map((f) => `${f} is in the Stryker command and does not exist`);
  const mutatedNames = Object.entries(strykerConfig._ranges ?? {}).filter(([k]) => !k.startsWith('_')).flatMap(([, v]) => v);
  for (const dir of testDirs) {
    for (const f of readdirSync(join(root, dir)).filter((x) => /\.test\.m?js$/.test(x))) {
      const used = importsAny(readFileSync(join(root, dir, f), 'utf8'), mutatedNames);
      if (used.length && !inCommand.includes(`${dir}/${f}`)) problems.push(`${dir}/${f} imports ${used.join(', ')} but is not in the Stryker command`);
    }
  }
  return problems;
}

export function strykerProblems(strykerConfig, { root, minBreak, testDirs }) {
  return [...rangeProblems(strykerConfig, root), ...floorProblems(strykerConfig, minBreak), ...commandProblems(strykerConfig, root, testDirs)];
}

// "example/test/*.test.js" -> "example/test": the directory part of a test pattern, up to the first glob segment.
export function globBase(pattern) {
  const parts = pattern.split('/');
  const firstGlob = parts.findIndex((s) => s.includes('*'));
  return parts.slice(0, firstGlob < 0 ? -1 : firstGlob).join('/') || '.';
}

const testDirsOf = (config) => [...new Set(config.tests.map(globBase).filter((d) => existsSync(join(config.root, d))))];

function summary(strykerConfig, problems) {
  const mutate = strykerConfig.mutate ?? [];
  const ranged = mutate.filter((m) => m.includes(':')).length;
  return `Stryker config · ${mutate.length} mutate entries (${ranged} by line range) · floor ${strykerConfig.thresholds?.break} · ${problems.length} problems`;
}

export async function run(argv, { config, out }) {
  const { flags } = parseFlags(argv, { stryker: { type: 'string' } });
  const path = config.at(flags.stryker ?? config.mutation.config);
  if (!existsSync(path)) { out.error(`No Stryker config at ${path}`); return EXIT.notMeasured; }
  const strykerConfig = JSON.parse(readFileSync(path, 'utf8'));
  const testDirs = strykerConfig._testDirs ?? testDirsOf(config);
  const problems = strykerProblems(strykerConfig, { root: config.root, minBreak: config.mutation.minBreak, testDirs });
  for (const p of problems) out.log(`x ${p}`);
  out.log(summary(strykerConfig, problems));
  return problems.length ? EXIT.failed : EXIT.ok;
}
