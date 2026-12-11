// A minimal lcov reader: per file, the hit count of every line (DA) and of every branch (BRDA).
import { resolve } from 'node:path';

function splitTag(line) {
  const colon = line.indexOf(':');
  return colon < 0 ? [line.trim(), ''] : [line.slice(0, colon), line.slice(colon + 1).trim()];
}

function addEntry(record, tag, value) {
  if (tag === 'DA') {
    const [line, hits] = value.split(',').map(Number);
    record.lines.set(line, hits);
  } else if (tag === 'BRDA') {
    const parts = value.split(',');
    record.branches.push([Number(parts[0]), parts[3] === '-' ? 0 : Number(parts[3])]);
  }
}

// Map(absolute file path → { lines: Map(line → hits), branches: [[line, hits]] }).
export function parseLcov(text, root = process.cwd()) {
  const files = new Map();
  let record = null;
  for (const raw of text.split('\n')) {
    const [tag, value] = splitTag(raw);
    if (tag === 'SF') {
      record = { lines: new Map(), branches: [] };
      files.set(resolve(root, value), record);
    } else if (record) {
      addEntry(record, tag, value);
    }
  }
  return files;
}

const TOTAL_TAGS = { LF: 'linesFound', LH: 'linesHit', BRF: 'branchesFound', BRH: 'branchesHit' };

// Whole-run totals from the LF/LH/BRF/BRH summary lines.
export function lcovTotals(text) {
  const totals = { linesFound: 0, linesHit: 0, branchesFound: 0, branchesHit: 0 };
  for (const raw of text.split('\n')) {
    const [tag, value] = splitTag(raw);
    if (tag in TOTAL_TAGS) totals[TOTAL_TAGS[tag]] += Number(value);
  }
  return totals;
}

const ratio = (hit, all) => (all.length ? hit.length / all.length : 0);

// Coverage of the lines [start, end] of one file. Branch coverage when the range has branches beyond the function
// entry itself, because with long lines a line can be "covered" while one of its paths never ran; line coverage
// otherwise. When both exist, the lower of the two.
export function rangeCoverage(record, start, end) {
  if (!record) return 0;
  const inRange = ([line]) => line >= start && line <= end;
  const lines = [...record.lines.entries()].filter(inRange);
  const lineCoverage = ratio(lines.filter(([, hits]) => hits > 0), lines);
  const branches = record.branches.filter(inRange);
  if (branches.length <= 1) return lineCoverage;
  return Math.min(lineCoverage, ratio(branches.filter(([, hits]) => hits > 0), branches));
}
