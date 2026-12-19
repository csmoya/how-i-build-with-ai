// Layer 8 for Quill: every golden promise of example/event-model/model.js, run against the real tool handlers.
// A case gets a fresh, empty notebook and asserts what the promise says, no more. Before trusting a new case, break
// the code that keeps the promise and watch the case fail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadModel } from '../../src/event-model/model.mjs';
import { goldenTests } from '../../src/event-model/golden.mjs';
import { callTool, emptyState } from '../src/quill.mjs';

const model = loadModel(fileURLToPath(new URL('../event-model/model.js', import.meta.url)));
const text = (r) => r.content.map((c) => c.text).join('\n');

const notebook = () => {
  const state = emptyState();
  const tool = (name, args) => callTool(state, name, args);
  return { state, tool };
};

const CASES = {
  'jot.found-again'({ tool }) {
    const { id } = tool('add_note', { title: 'Kettle descaling', body: 'Vinegar and water, once a month.' }).structuredContent;
    assert.deepEqual(tool('find_notes', { query: 'kettle' }).structuredContent.hits.map((h) => h.id), [id]);
    assert.match(text(tool('open_note', { id })), /Vinegar and water, once a month\./);
  },
  'jot.blank'({ state, tool }) {
    const r = tool('add_note', { title: '   ', body: 'Something' });
    assert.equal(r.isError, true);
    assert.match(text(r), /title is required/);
    assert.equal(state.notes.length, 0);
  },
  'todo.bad-date'({ state, tool }) {
    const r = tool('add_task', { text: 'Renew the passport', due: '12/01/2026' });
    assert.equal(r.isError, true);
    assert.match(text(r), /YYYY-MM-DD/);
    assert.equal(state.tasks.length, 0);
  },
  'overview.counts'({ tool }) {
    tool('add_note', { title: 'One', body: 'First note' });
    tool('add_note', { title: 'Two', body: 'Second note' });
    tool('add_task', { text: 'Water the plants' });
    tool('complete_task', { id: tool('add_task', { text: 'Pay the rent' }).structuredContent.id });
    const { notes, openTasks } = tool('get_overview', {}).structuredContent;
    assert.deepEqual({ notes, openTasks }, { notes: 2, openTasks: 1 });
  },
  'search.title-first'({ tool }) {
    const inBody = tool('add_note', { title: 'Weekend plans', body: 'Maybe some sourdough baking.' }).structuredContent.id;
    const inTitle = tool('add_note', { title: 'Sourdough starter', body: 'Feed it twice a day.' }).structuredContent.id;
    assert.deepEqual(tool('find_notes', { query: 'sourdough' }).structuredContent.hits.map((h) => h.id), [inTitle, inBody]);
  },
  'done.leaves-open-list'({ tool }) {
    const { id } = tool('add_task', { text: 'Book the dentist' }).structuredContent;
    tool('complete_task', { id });
    assert.deepEqual(tool('list_tasks', { status: 'open' }).structuredContent.tasks, []);
    assert.deepEqual(tool('list_tasks', { status: 'done' }).structuredContent.tasks.map((t) => t.id), [id]);
  },
  'remove.two-steps'({ state, tool }) {
    const { id } = tool('add_note', { title: 'Bike tyre pressure', body: 'Road tyres around 6 bar.' }).structuredContent;
    assert.equal(tool('remove_note', { id }).structuredContent.pending, id, 'shows exactly which note would go');
    assert.deepEqual(state.notes.map((n) => n.id), [id]);
  },
  'remove.truthy-is-no'({ state, tool }) {
    const { id } = tool('add_note', { title: 'Bike tyre pressure', body: 'Road tyres around 6 bar.' }).structuredContent;
    tool('remove_note', { id, confirm: 'yes' });
    assert.deepEqual(state.notes.map((n) => n.id), [id]);
  },
};

goldenTests(model, CASES, { test, fresh: notebook });
