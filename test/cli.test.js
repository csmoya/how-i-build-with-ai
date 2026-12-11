import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main, usage, configPathFrom, COMMANDS } from '../src/cli.mjs';
import { loadConfig, merge, findConfig, DEFAULTS } from '../src/config.mjs';
import { sourceFiles, isExcluded } from '../src/code/files.mjs';
import { sink } from './helpers.mjs';

test('usage lists every command; no command prints it and exits 0, an unknown one exits 1', async () => {
  for (const name of Object.keys(COMMANDS)) assert.match(usage(), new RegExp(`\\b${name}\\b`));
  assert.equal(await main([], sink().out), 0);
  assert.equal(await main(['frobnicate'], sink().out), 1);
});

test('a command that throws is reported with its name and exits 1', async () => {
  const s = sink();
  assert.equal(await main(['complexity', '--no-such-flag'], s.out), 1);
  assert.match(s.text(), /ohc complexity: Unknown option '--no-such-flag'/);
});

test('--config is read in both spellings', () => {
  assert.equal(configPathFrom(['--config', 'a.json']), 'a.json');
  assert.equal(configPathFrom(['--config=b.json']), 'b.json');
  assert.equal(configPathFrom(['-v']), undefined);
});

test('config: deep merge with defaults, found from a subdirectory, paths relative to the file', () => {
  const root = mkdtempSync(join(tmpdir(), 'ohc-cfg-'));
  mkdirSync(join(root, 'deep', 'er'), { recursive: true });
  writeFileSync(join(root, 'harness.config.json'), JSON.stringify({ crap: { threshold: 20 }, sources: ['lib'] }));
  const config = loadConfig({ cwd: join(root, 'deep', 'er') });
  assert.equal(config.root, root);
  assert.equal(config.crap.threshold, 20);
  assert.equal(config.crap.baseline, DEFAULTS.crap.baseline);
  assert.deepEqual(config.sources, ['lib']);
  assert.equal(config.at('x/y.json'), join(root, 'x/y.json'));
  assert.equal(config.at(null), null);
  assert.equal(findConfig('/'), null);
  assert.deepEqual(merge({ a: { b: 1, c: 2 } }, { a: { b: 3 }, d: [1] }), { a: { b: 3, c: 2 }, d: [1] });
});

test('sourceFiles walks directories, skips node_modules, and honours prefix and suffix excludes', () => {
  const root = mkdtempSync(join(tmpdir(), 'ohc-files-'));
  for (const f of ['src/a.js', 'src/b.mjs', 'src/c.gen.js', 'src/vendor/d.js', 'src/node_modules/e.js', 'src/f.ts']) {
    mkdirSync(join(root, f, '..'), { recursive: true });
    writeFileSync(join(root, f), '');
  }
  const files = sourceFiles(root, ['src'], ['src/vendor', '*.gen.js']).map((f) => f.slice(root.length + 1));
  assert.deepEqual(files, ['src/a.js', 'src/b.mjs']);
  assert.equal(isExcluded('src/vendored.js', ['src/vendor']), false);
});
