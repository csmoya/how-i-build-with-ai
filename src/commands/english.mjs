// ohc english: names and comments in English, in JavaScript and Python. Strings are content and are not read. A new
// name or comment in Spanish fails; the ones already there go in a baseline, so a project can adopt the gate today and
// rename at its own pace, and a renamed one leaves the baseline with --fix-baseline.
//
//   ohc english [files...] [--fix-baseline] [--json]
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseFlags, EXIT } from '../args.mjs';
import { isExcluded } from '../code/files.mjs';
import { findings } from '../code/english.mjs';

const OPTIONS = { 'fix-baseline': { type: 'boolean' }, json: { type: 'boolean' } };
const CODE = /\.(m|c)?js$|\.ts$|\.py$/;
const SKIPPED = new Set(['node_modules', '.git', '.stryker-tmp', 'reports', 'coverage', '.venv', 'venv', '__pycache__', 'dist', 'build']);

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(path));
    else if (CODE.test(entry.name)) out.push(path);
  }
  return out;
}

export function codeFiles(root, paths, exclude = []) {
  const all = paths.map((p) => resolve(root, p)).filter(existsSync).flatMap((p) => (statSync(p).isDirectory() ? walk(p) : [p]));
  return [...new Set(all)].filter((f) => !isExcluded(relative(root, f), exclude)).sort();
}

export function scanFiles(files, root, allow) {
  return files.flatMap((file) => findings(readFileSync(file, 'utf8'), { python: file.endsWith('.py'), allow })
    .map((f) => ({ file: relative(root, file), ...f })));
}

export const keyOf = (f) => `${f.file} ${f.kind} ${f.what}`;

const readKeys = (path) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).accepted ?? [] : []);

const describe = (f) => `${f.file}:${f.line} ${f.kind === 'name' ? `name ${f.what} (${f.words.join(', ')})` : `comment "${f.what}"`}`;

export async function run(argv, { config, out }) {
  const { flags, positionals } = parseFlags(argv, OPTIONS);
  const settings = config.english;
  const files = codeFiles(config.root, positionals.length ? positionals : settings.paths ?? config.sources, [...config.exclude, ...settings.exclude]);
  if (!files.length) { out.error('ohc english: no JavaScript or Python files to read.'); return EXIT.notMeasured; }
  const found = scanFiles(files, config.root, settings.allow);
  const baselinePath = config.at(settings.baseline);
  if (flags['fix-baseline']) {
    mkdirSync(dirname(baselinePath), { recursive: true });
    writeFileSync(baselinePath, `${JSON.stringify({ accepted: [...new Set(found.map(keyOf))].sort() }, null, 1)}\n`);
    out.log(`Baseline fixed: ${found.length} names and comments in Spanish accepted for now.`);
    return EXIT.ok;
  }
  return report(found, new Set(readKeys(baselinePath)), files.length, { json: flags.json, out });
}

function report(found, accepted, fileCount, { json, out }) {
  const fresh = found.filter((f) => !accepted.has(keyOf(f)));
  const gone = [...accepted].filter((k) => !found.some((f) => keyOf(f) === k)).length;
  if (json) out.log(JSON.stringify({ files: fileCount, found: found.length, new: fresh.length, renamed: gone }));
  else {
    for (const f of fresh) out.log(`NEW in Spanish: ${describe(f)}`);
    if (fresh.length) out.log('Write code in English: names, files and comments. Only text between quotes may be in another language. A word you mean goes in english.allow.');
    const renamed = gone ? ` · ${gone} renamed: --fix-baseline` : '';
    out.log(`English · ${fileCount} files · ${found.length} in Spanish (baseline ${accepted.size}) · new ${fresh.length}${renamed}`);
  }
  return fresh.length ? EXIT.failed : EXIT.ok;
}
