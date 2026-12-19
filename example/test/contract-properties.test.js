// Properties written from the contract alone: example/src/tools.mjs, which is all the model ever reads. The properties
// in properties.test.js were written by someone who had the code open, so they hold what the code already did. These
// hold the server to what its tool list says: "Read-only", the input schemas, "without confirm it only shows".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { callTool } from '../src/quill.mjs';
import { TOOLS, WRITE_TOOLS } from '../src/tools.mjs';
import { forAll } from './property.mjs';

const SEED = readFileSync(new URL('../data/seed.json', import.meta.url), 'utf8');
const seedState = () => JSON.parse(SEED);
const int = (g, min, max) => min + Math.floor(g.next() * (max - min + 1));

// A value the schema allows. Ids are drawn around the ones that exist, so some calls hit and some miss.
function valid(g, name, schema) {
  if (schema.enum) return g.pick(schema.enum);
  if (schema.type === 'integer') return int(g, schema.minimum ?? 0, schema.maximum ?? 50);
  if (schema.type === 'boolean') return g.next() < 0.5;
  if (schema.type === 'array') return Array.from({ length: int(g, 0, 3) }, () => g.word());
  if (name === 'id') return `${g.pick(['n', 't'])}${int(g, 1, 15)}`;
  if (name === 'due') return g.pick(['2026-03-14', '2027-12-31']);
  return g.pick(['sourdough', 'bike tyre', 'garden plan', g.word(), `${g.word()} ${g.word()}`]);
}

function validArguments(g, tool) {
  const { properties, required } = tool.inputSchema;
  return Object.fromEntries(Object.entries(properties).filter(([key]) => required.includes(key) || g.next() < 0.5).map(([key, schema]) => [key, valid(g, key, schema)]));
}

// A value of another type than the schema says, or outside its bounds.
function invalid(g, schema) {
  if (schema.enum) return g.pick(['', 'OPEN', 7]);
  if (schema.type === 'integer') return g.pick([(schema.minimum ?? 0) - 1, (schema.maximum ?? 50) + 1, 2.5, '3', null]);
  if (schema.type === 'boolean') return g.pick(['true', 1, 'yes', null]);
  if (schema.type === 'array') return g.pick(['one', 3, { 0: 'a' }, [1, 2], [null]]);
  return g.pick([7, true, null, ['a'], {}]);
}

const READ_ONLY = TOOLS.filter((t) => /Read-only/.test(t.description));
const TAKES_ARGUMENTS = TOOLS.filter((t) => Object.keys(t.inputSchema.properties).length);

test('the contract itself: every tool says whether it writes, and the two lists agree', () => {
  assert.deepEqual(READ_ONLY.map((t) => t.name).sort(), TOOLS.map((t) => t.name).filter((n) => !WRITE_TOOLS.includes(n)).sort());
  for (const t of TOOLS) assert.equal(t.inputSchema.additionalProperties, false, t.name);
});

test('a tool that says "Read-only" changes nothing, whatever it is asked and whether it finds it or not', () => {
  forAll((g, i) => {
    const state = seedState();
    const tool = g.pick(READ_ONLY);
    const args = validArguments(g, tool);
    callTool(state, tool.name, args);
    assert.deepEqual(state, seedState(), `run ${i}: ${tool.name} ${JSON.stringify(args)}`);
  });
});

test('an argument the schema does not list is refused and changes nothing', () => {
  forAll((g, i) => {
    const state = seedState();
    const tool = g.pick(TOOLS);
    const args = { ...validArguments(g, tool), [g.pick(['force', 'all', 'userId', 'confirmed', 'path'])]: g.pick([true, '*', 1]) };
    const r = callTool(state, tool.name, args);
    assert.equal(r.isError, true, `run ${i}: ${tool.name} ${JSON.stringify(args)} was accepted`);
    assert.deepEqual(state, seedState(), `run ${i}: ${tool.name} ${JSON.stringify(args)}`);
  });
});

test('a value of the wrong type or out of bounds is refused, changes nothing, and never breaks a later call', () => {
  forAll((g, i) => {
    const state = seedState();
    const tool = g.pick(TAKES_ARGUMENTS);
    const key = g.pick(Object.keys(tool.inputSchema.properties));
    const args = { ...validArguments(g, tool), [key]: invalid(g, tool.inputSchema.properties[key]) };
    const said = `run ${i}: ${tool.name} ${JSON.stringify(args)}`;
    const r = callTool(state, tool.name, args);
    assert.equal(r.isError, true, `${said} was accepted`);
    assert.deepEqual(state, seedState(), said);
    for (const note of state.notes) assert.equal(callTool(state, 'open_note', { id: note.id }).isError, undefined, said);
  });
});

test('leaving out a required argument is an error that names it', () => {
  forAll((g, i) => {
    const state = seedState();
    const tool = g.pick(TOOLS.filter((t) => t.inputSchema.required.length));
    const missing = g.pick(tool.inputSchema.required);
    const { [missing]: _left, ...args } = validArguments(g, tool);
    const r = callTool(state, tool.name, args);
    assert.equal(r.isError, true, `run ${i}: ${tool.name} without ${missing}`);
    assert.match(r.content[0].text, new RegExp(missing), `run ${i}`);
    assert.deepEqual(state, seedState(), `run ${i}`);
  });
});

test('remove_note "without confirm only shows": nothing but confirm: true ever deletes, and then only that note', () => {
  forAll((g, i) => {
    const state = seedState();
    const id = `n${int(g, 1, 14)}`;
    const args = g.pick([{ id }, { id, confirm: false }]);
    callTool(state, 'remove_note', args);
    assert.deepEqual(state, seedState(), `run ${i}: ${JSON.stringify(args)}`);
    const before = state.notes.map((n) => n.id);
    callTool(state, 'remove_note', { id, confirm: true });
    assert.deepEqual(state.notes.map((n) => n.id), before.filter((n) => n !== id), `run ${i}: ${id}`);
    assert.deepEqual(state.tasks, seedState().tasks, `run ${i}`);
  });
});

test('find_notes never returns more than the limit it was given, and five when it was given none', () => {
  forAll((g, i) => {
    const state = seedState();
    for (let k = int(g, 0, 20); k > 0; k--) callTool(state, 'add_note', { title: `garden ${g.word()}`, body: 'garden plan' });
    const limit = g.next() < 0.3 ? undefined : int(g, 1, 20);
    const hits = callTool(state, 'find_notes', { query: 'garden', ...(limit ? { limit } : {}) }).structuredContent.hits;
    assert.ok(hits.length <= (limit ?? 5), `run ${i}: limit ${limit}, ${hits.length} hits`);
  });
});

// Found by the scenarios with real Claude on 19 December 2026: when a result carries structuredContent, Claude Code
// hands the model that and not the text. open_note returned { id } there, so the model never saw the note.
test('open_note "Read one note in full": the structured result, which is the part the model is given, is the whole note', () => {
  forAll((g, i) => {
    const state = seedState();
    const note = g.pick(state.notes);
    const { id, title, body, tags } = callTool(state, 'open_note', { id: note.id }).structuredContent;
    assert.deepEqual({ id, title, body, tags }, note, `run ${i}: ${note.id}`);
  });
});

test('open_note gives the whole note in its structured result, and remove_note says there that nothing was deleted yet', () => {
  const state = seedState();
  const opened = callTool(state, 'open_note', { id: 'n11' }).structuredContent;
  assert.match(opened.body, /raise the tempo by 5 bpm a week/);
  assert.deepEqual([opened.id, opened.title, opened.tags], ['n11', 'Guitar practice plan', ['music', 'guitar']]);
  const preview = callTool(state, 'remove_note', { id: 'n3' }).structuredContent;
  assert.equal(preview.deleted, false);
  assert.equal(preview.title, 'Bike tyre pressure');
  assert.match(preview.next, /Ask the user to confirm; nothing was deleted/);
  assert.equal(callTool(state, 'remove_note', { id: 'n3', confirm: true }).structuredContent.deleted, 'n3');
});
