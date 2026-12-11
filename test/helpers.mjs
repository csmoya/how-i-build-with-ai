// Shared test helpers: a temp project with its own harness.config.json, and an output sink that records lines.
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { loadConfig } from '../src/config.mjs';

export function sink() {
  const lines = { log: [], error: [] };
  return { out: { log: (m) => lines.log.push(String(m)), error: (m) => lines.error.push(String(m)) }, lines, text: () => [...lines.log, ...lines.error].join('\n') };
}

// files: { 'relative/path': 'content' | object (written as JSON) }
export function tempProject(files, config = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ohc-test-'));
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), typeof content === 'string' ? content : JSON.stringify(content));
  }
  writeFileSync(join(root, 'harness.config.json'), JSON.stringify(config));
  return { root, config: loadConfig({ cwd: root }) };
}
