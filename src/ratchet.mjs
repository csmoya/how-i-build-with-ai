// A ratchet does not ask for a target number. It asks that nothing gets worse: no new entry above the threshold, and
// no listed entry with a higher value than its baseline. When an entry improves, fixing the baseline drops it from the
// list so it cannot quietly come back.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const round1 = (x) => Math.round(x * 10) / 10;

// The worst value per key. Keys are "file name", not lines: lines move with every edit, names rarely do.
export function worstByKey(rows, keyOf, valueOf) {
  const worst = {};
  for (const row of rows) {
    const key = keyOf(row);
    worst[key] = Math.max(worst[key] ?? -Infinity, round1(valueOf(row)));
  }
  return worst;
}

// `slack` absorbs noise in measures that are not integers (CRAP moves a little when coverage moves a little).
export function compareToBaseline(current, baseline, slack = 0) {
  const added = Object.entries(current).filter(([key]) => !(key in baseline));
  const worse = Object.entries(current).filter(([key, value]) => key in baseline && value > baseline[key] + slack)
    .map(([key, value]) => [key, baseline[key], value]);
  const improved = Object.keys(baseline).filter((key) => !(key in current));
  return { added, worse, improved, failed: added.length > 0 || worse.length > 0 };
}

export function readBaseline(path) {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).entries ?? {} : {};
}

export function writeBaseline(path, threshold, entries) {
  const sorted = Object.fromEntries(Object.entries(entries).sort(([a], [b]) => a.localeCompare(b)));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ threshold, entries: sorted }, null, 2)}\n`);
}

export function describeComparison(result, threshold) {
  const lines = [];
  for (const [key, value] of result.added) lines.push(`NEW above ${threshold}: ${key} (${value})`);
  for (const [key, before, after] of result.worse) lines.push(`WORSE: ${key} (${before} -> ${after})`);
  return lines;
}
