// `ohc differential`: the same generated calls sent to the server as it was at a base ref and as it is now. A change
// that is supposed to keep behaviour (a refactor, a speed-up) must answer the same, call by call, and leave the same state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { tempProject } from './helpers.mjs';
import { run, random } from '../src/commands/differential.mjs';
import { loadConfig } from '../src/config.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const ADAPTER = `export function sequence(rnd) {
  const calls = [{ name: 'get_overview', arguments: {} }];
  for (let i = rnd.int(2, 5); i > 0; i--) calls.push(rnd.pick([
    { name: 'add_note', arguments: { title: 'note ' + rnd.int(1, 9), body: rnd.pick(['bread', 'bike', 'garden']) } },
    { name: 'find_notes', arguments: { query: rnd.pick(['bread', 'bike', 'tyre pressure', 'garden plan']) } },
    { name: 'remove_note', arguments: { id: 'n' + rnd.int(1, 14), confirm: rnd.bool() } },
  ]));
  return calls;
}
`;

function repository() {
  const { root } = tempProject({ 'calls.mjs': ADAPTER }, { server: { command: 'node', args: ['src/server.mjs'], stateEnv: 'QUILL_DB' },
    differential: { calls: 'calls.mjs', seed: 'seed.json', runs: 12 } });
  cpSync(`${ROOT}example/src`, `${root}/src`, { recursive: true });
  cpSync(`${ROOT}example/data/seed.json`, `${root}/seed.json`);
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'base');
  const edit = (rel, from, to) => { const text = readFileSync(`${root}/${rel}`, 'utf8'); assert.ok(text.includes(from), from); writeFileSync(`${root}/${rel}`, text.replace(from, to)); };
  const ohc = async (...argv) => {
    const said = [];
    const code = await run(argv, { config: loadConfig({ cwd: root }), out: { log: (m) => said.push(m), error: (m) => said.push(m) } });
    return { code, text: said.join('\n') };
  };
  return { root, git, edit, ohc };
}

test('the generator is seeded: the same seed gives the same sequence, another seed another one', () => {
  const draw = (seed) => { const r = random(seed); return [r.int(1, 1000), r.int(1, 1000), r.pick(['a', 'b', 'c']), r.bool()]; };
  assert.deepEqual(draw(7), draw(7));
  assert.notDeepEqual(draw(7), draw(8));
  const firsts = new Set(Array.from({ length: 50 }, (_, i) => random(i + 1).int(0, 9)));
  assert.ok(firsts.size >= 8, 'the first value of consecutive seeds covers its range');
});

test('a change that keeps behaviour answers the same on every call: 0 differ, exit 0', async () => {
  const { edit, ohc } = repository();
  edit('src/quill.mjs', 'const SNIPPET = 80;', 'const SNIPPET = 40 + 40;');
  const r = await ohc('--base', 'HEAD');
  assert.match(r.text, /Differential · 12 sequences · \d+ calls · 0 differ from HEAD/);
  assert.equal(r.code, 0);
});

test('a change in what a tool answers is found, with the seed, the call and both answers; --report never fails', async () => {
  const { edit, ohc } = repository();
  edit('src/quill.mjs', 'nothing was deleted.`', 'nothing was removed.`');
  const r = await ohc('--base', 'HEAD');
  assert.equal(r.code, 1);
  assert.match(r.text, /[1-9]\d* differ from HEAD/);
  assert.match(r.text, /seed \d+, call \d+: remove_note \{"id":"n\d+","confirm":false\}/);
  assert.match(r.text, /base: This would delete .* nothing was deleted\./);
  assert.match(r.text, /now: {2}This would delete .* nothing was removed\./);
  assert.equal((await ohc('--base', 'HEAD', '--report')).code, 0);
});

test('a change that answers the same and leaves another state is found too', async () => {
  const { edit, ohc } = repository();
  edit('src/quill.mjs', "body: requireText(body, 'body'), tags };", "body: requireText(body, 'body'), tags: [...tags, 'new'] };");
  const r = await ohc('--base', 'HEAD', '--runs', '6');
  assert.equal(r.code, 1);
  assert.match(r.text, /the state left behind differs/);
});

test('without an adapter or with an unknown base it cannot measure: exit 2', async () => {
  const { ohc, root } = repository();
  assert.equal((await ohc('--base', 'no-such-ref')).code, 2);
  const config = JSON.parse(readFileSync(`${root}/harness.config.json`, 'utf8'));
  delete config.differential.calls;
  writeFileSync(`${root}/harness.config.json`, JSON.stringify(config));
  assert.equal((await ohc('--base', 'HEAD')).code, 2);
});

test('Quill has its own calls and the command runs on this repository against its last commit', async () => {
  const said = [];
  const code = await run(['--base', 'HEAD', '--runs', '5'], { config: loadConfig({ cwd: ROOT }), out: { log: (m) => said.push(m), error: (m) => said.push(m) } });
  assert.match(said.join('\n'), /Differential · 5 sequences · \d+ calls · \d+ differ from HEAD/);
  assert.ok(code === 0 || code === 1);
});
