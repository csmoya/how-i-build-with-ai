// JSON Lines: one JSON value per line. Blank lines and lines starting with // are skipped, so query sets can carry notes.
import { readFileSync } from 'node:fs';

export function readJsonl(path) {
  return readFileSync(path, 'utf8').split('\n').filter((l) => l.trim() && !l.trimStart().startsWith('//')).map((l) => JSON.parse(l));
}
