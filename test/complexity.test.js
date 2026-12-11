import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../src/commands/complexity.mjs';
import { sink, tempProject } from './helpers.mjs';

const tangled = `export function tangled(a, b, c) {
  if (a) return 1;
  if (b) return 2;
  if (c) return 3;
  return a && b ? 4 : 5;
}
export const calm = () => 0;
`;
const project = () => tempProject({ 'src/a.mjs': tangled, 'src/vendor/big.mjs': tangled }, { exclude: ['src/vendor'], complexity: { threshold: 4 } });

test('a new function above the threshold fails, and the excluded path is not read', async () => {
  const { config } = project();
  const s = sink();
  assert.equal(await run([], { config, out: s.out }), 1);
  assert.match(s.text(), /NEW above 4: src\/a\.mjs tangled \(6\)/);
  assert.doesNotMatch(s.text(), /vendor/);
});

test('--fix-baseline accepts it; getting worse fails again; getting better is reported', async () => {
  const { config, root } = project();
  assert.equal(await run(['--fix-baseline'], { config, out: sink().out }), 0);
  assert.equal(await run([], { config, out: sink().out }), 0);
  const { writeFileSync } = await import('node:fs');
  writeFileSync(`${root}/src/a.mjs`, tangled.replace('if (c) return 3;', 'if (c) return 3;\n  if (a || c) return 9;'));
  const worse = sink();
  assert.equal(await run([], { config, out: worse.out }), 1);
  assert.match(worse.text(), /WORSE: src\/a\.mjs tangled \(6 -> 8\)/);
  writeFileSync(`${root}/src/a.mjs`, 'export const calm = () => 0;\n');
  const better = sink();
  assert.equal(await run([], { config, out: better.out }), 0);
  assert.match(better.text(), /1 improved: --fix-baseline/);
});

test('--json reports counts', async () => {
  const { config } = project();
  const s = sink();
  await run(['--json'], { config, out: s.out });
  assert.deepEqual(JSON.parse(s.lines.log[0]), { functions: 2, over: 1, max: 6 });
});
