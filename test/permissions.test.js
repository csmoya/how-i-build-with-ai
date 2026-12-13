import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { measure, variants, orderTools, compare, checkClasses, anonymousOpen, failures, CLASSES } from '../src/permissions/matrix.mjs';
import { run } from '../src/commands/permissions.mjs';
import { loadConfig } from '../src/config.mjs';
import { sink, tempProject } from './helpers.mjs';

const root = new URL('../', import.meta.url);
const config = loadConfig({ path: fileURLToPath(new URL('harness.config.json', root)) });
const settings = config.permissions;
const baseline = JSON.parse(readFileSync(config.at(settings.baseline), 'utf8'));
const real = await import(config.at(settings.adapter));
const leaky = await import('./fixtures/leaky-permissions-adapter.mjs');

test('variants: every combination of an id and the space it lives in is tried, with duplicates dropped', () => {
  const tool = { inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' }, space: { type: 'string' }, flag: { type: 'boolean' } } } };
  const ctx = { fields: [['id', /^id$/], ['space', /^space$/]], pools: { id: ['a', 'b'], space: ['x', 'y'] } };
  const out = variants(tool, ctx).map((v) => `${v.id ?? '-'}${v.space ?? '-'}`);
  assert.deepEqual(['ax', 'bx', 'ay', 'by'].filter((c) => !out.includes(c)), []);
  const all = variants(tool, ctx).map((v) => JSON.stringify(v));
  assert.equal(new Set(all).size, all.length);
  assert.deepEqual(variants({ name: 'n' }, ctx), [{}]);
});

test('variants: enums, numbers, arrays and nested objects get values, and a field with no pool gets a probe', () => {
  const tool = { inputSchema: { type: 'object', properties: { mode: { enum: ['one', 'two'] }, n: { type: 'integer', minimum: 3 }, list: { type: 'array', items: { type: 'string' } },
    deep: { type: 'object', properties: { id: { type: 'string' } } }, free: { type: 'string' } } } };
  const ctx = { fields: [['id', /^id$/]], pools: { id: ['owner-1'] } };
  const first = variants(tool, ctx)[1];
  assert.deepEqual(first, { mode: 'one', n: 3, list: ['probe'], deep: { id: 'owner-1' }, free: 'probe' });
  assert.equal(variants(tool, ctx).some((v) => v.mode === 'two'), true);
});

test('orderTools puts reads first and deletions last', () => {
  const names = orderTools([{ name: 'z_del', annotations: { destructiveHint: true } }, { name: 'b' }, { name: 'a_read', annotations: { readOnlyHint: true } }]).map((t) => t.name);
  assert.deepEqual(names, ['a_read', 'b', 'z_del']);
});

test('on Quill Team nobody sees what is not theirs, the owner does not change, and every probe reaches what it may see', async () => {
  const r = await measure(real, settings);
  assert.deepEqual(r.leaks, []);
  assert.deepEqual(r.blind, []);
  assert.equal(r.ownerChanged, false);
  assert.deepEqual(failures(r, baseline, settings), []);
});

test('the gate can fail: a tool that answers a stranger as the owner leaks, and a guest that writes into the owner changes it', async () => {
  const r = await measure(leaky, settings);
  assert.ok(r.leaks.some((l) => l.identity === 'stranger' && l.tool === 'find_notes' && l.secret === 'note'), 'the stranger sees the owner note');
  assert.equal(r.ownerChanged, true);
  const lines = failures(r, baseline, settings);
  assert.ok(lines.some((l) => /^LEAK stranger · find_notes/.test(l)));
  assert.ok(lines.some((l) => /^OWNER CHANGED/.test(l)));
});

test('a probe that cannot reach what an identity may see is reported as blind', async () => {
  const wrapped = { setup: async (o) => { const w = await real.setup(o); return { ...w, as: (n) => async (t, a) => (n === 'guest' ? { isError: true, content: [] } : w.as(n)(t, a)) }; } };
  const r = await measure(wrapped, settings);
  assert.deepEqual(r.blind, ['guest never reaches the note secret']);
});

test('compare: a new tool, a flipped outcome and a removed tool are found', () => {
  const base = { a: { read: 'responds', gone: 'refuses', same: 'refuses' } };
  assert.deepEqual(compare({ a: { read: 'refuses', same: 'refuses', fresh: 'responds' } }, base), {
    added: ['a · fresh (responds)'], changed: ['a · read (responds, now refuses)'], removed: ['a · gone'] });
  assert.deepEqual(compare({ a: { x: 'refuses' } }), { added: ['a · x (refuses)'], changed: [], removed: [] });
});

test('checkClasses: a tool without a class, a placeholder and an unknown class all fail', () => {
  assert.deepEqual(checkClasses(['a', 'b', 'c', 'd'], { a: 'read', b: '?', d: 'admin' }), { undeclared: ['b', 'c'], invalid: ['d (admin)'] });
  assert.deepEqual(CLASSES.length, 4);
  assert.deepEqual(checkClasses(['a']), { undeclared: ['a'], invalid: [] });
});

test('an anonymous identity that can answer a changing tool fails; answering a read does not', () => {
  const identities = { demo: { anonymous: true }, member: {} };
  const matrix = { demo: { add: 'responds', read: 'responds', del: 'refuses' }, member: { add: 'responds' } };
  assert.deepEqual(anonymousOpen(matrix, identities, { add: 'write', read: 'read', del: 'destructive' }), ['demo · add (write)']);
});

test('a new tool with no declared class fails the gate, and a changed outcome fails it too', async () => {
  const r = await measure(real, settings);
  const { classes, matrix } = baseline;
  const noClass = failures(r, { classes: { ...classes, find_notes: undefined }, matrix }, settings);
  assert.deepEqual(noClass.filter((l) => l.startsWith('UNDECLARED')).length, 1);
  const flipped = structuredClone(matrix);
  flipped.stranger.get_overview = 'refuses';
  assert.ok(failures(r, { classes, matrix: flipped }, settings).some((l) => /^CHANGED outcome: stranger · get_overview/.test(l)));
  assert.ok(failures(r, { classes: { ...classes, add_note: 'admin' }, matrix }, settings).some((l) => /^INVALID/.test(l)));
});

test('ohc permissions on the example passes its gate', async () => {
  const s = sink();
  assert.equal(await run([], { config, out: s.out }), 0);
  assert.match(s.text(), /Permissions gate: no leaks/);
  assert.match(s.text(), /stranger/);
});

test('ohc permissions exits 1 on a leak and 2 when it cannot measure', async () => {
  const bad = sink();
  assert.equal(await run(['--adapter', 'test/fixtures/leaky-permissions-adapter.mjs'], { config, out: bad.out }), 1);
  assert.match(bad.text(), /LEAK stranger · find_notes/);
  assert.match(bad.text(), /FAILED/);
  const none = sink();
  assert.equal(await run([], { config: { ...config, permissions: { ...settings, adapter: null } }, out: none.out }), 2);
  const missing = sink();
  assert.equal(await run(['--baseline', 'nowhere.json'], { config, out: missing.out }), 2);
  assert.match(missing.text(), /No baseline yet/);
});

test('--write-baseline keeps declared classes, marks new tools as undeclared and refuses to bless a leak', async () => {
  const { config: tmp } = tempProject({}, { permissions: { ...settings, adapter: fileURLToPath(new URL('example/harness/permissions-adapter.mjs', root)) } });
  const first = sink();
  assert.equal(await run(['--write-baseline', '--json'], { config: tmp, out: first.out }), 0);
  assert.match(first.text(), /declare a class/);
  const file = tmp.at(tmp.permissions.baseline);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).classes.find_notes, '?');
  const gate = sink();
  assert.equal(await run([], { config: tmp, out: gate.out }), 1);
  assert.match(gate.text(), /UNDECLARED find_notes/);
  const refused = sink();
  const leakyPath = fileURLToPath(new URL('test/fixtures/leaky-permissions-adapter.mjs', root));
  assert.equal(await run(['--write-baseline', '--adapter', leakyPath], { config: tmp, out: refused.out }), 1);
  assert.match(refused.text(), /not written/);
});
