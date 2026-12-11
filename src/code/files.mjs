// The source files a gate looks at: every .js/.mjs/.cjs file under the configured paths, minus the excluded ones.
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const SOURCE = /\.(m|c)?js$/;
const ALWAYS_SKIPPED = new Set(['node_modules', '.git', '.stryker-tmp', 'reports', 'coverage']);

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (ALWAYS_SKIPPED.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(path));
    else if (SOURCE.test(entry.name)) out.push(path);
  }
  return out;
}

const expand = (path) => (statSync(path).isDirectory() ? walk(path) : [path]);

export function isExcluded(rel, patterns) {
  return patterns.some((p) => rel === p || rel.startsWith(p.endsWith('/') ? p : `${p}/`) || (p.startsWith('*') && rel.endsWith(p.slice(1))));
}

// Absolute paths, sorted, deduplicated. `exclude` entries are path prefixes ("src/vendor") or suffixes ("*.gen.js").
export function sourceFiles(root, paths, exclude = []) {
  const all = paths.flatMap((p) => expand(resolve(root, p)));
  return [...new Set(all)].filter((f) => !isExcluded(relative(root, f), exclude)).sort();
}

export const readLines = (file) => readFileSync(file, 'utf8').split('\n');
