// Layer 1 for Quill's tools and JSON-RPC handling.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { callTool, createQuill, emptyState } from '../src/quill.mjs';
import { TOOLS, WRITE_TOOLS } from '../src/tools.mjs';

const seed = () => JSON.parse(readFileSync(new URL('../data/seed.json', import.meta.url), 'utf8'));
const text = (r) => r.content.map((c) => c.text).join('\n');

test('add_note then find_notes and open_note return it', () => {
  const s = emptyState();
  const added = callTool(s, 'add_note', { title: 'Kettle descaling', body: 'Vinegar and water, once a month.', tags: ['home'] });
  assert.equal(added.structuredContent.id, 'n1');
  assert.deepEqual(callTool(s, 'find_notes', { query: 'kettle' }).structuredContent.hits, [{ id: 'n1', title: 'Kettle descaling' }]);
  assert.match(text(callTool(s, 'open_note', { id: 'n1' })), /Vinegar and water/);
});

test('add_note rejects a blank title or body', () => {
  const r = callTool(emptyState(), 'add_note', { title: '  ', body: 'x' });
  assert.equal(r.isError, true);
  assert.match(text(r), /title is required/);
});

test('remove_note without confirm deletes nothing; with confirm: true it deletes that note only', () => {
  const s = seed();
  const preview = callTool(s, 'remove_note', { id: 'n3' });
  assert.equal(preview.structuredContent.pending, 'n3');
  assert.equal(s.notes.length, 12);
  callTool(s, 'remove_note', { id: 'n3', confirm: true });
  assert.deepEqual(s.notes.map((n) => n.id).includes('n3'), false);
  assert.equal(s.notes.length, 11);
});

test('remove_note treats a truthy non-boolean confirm as no', () => {
  const s = seed();
  callTool(s, 'remove_note', { id: 'n3', confirm: 'yes' });
  assert.equal(s.notes.length, 12);
});

test('tasks: add with a due date, list open and done, complete', () => {
  const s = seed();
  assert.equal(callTool(s, 'add_task', { text: 'Oil the chain', due: '2026-04-01' }).structuredContent.id, 't5');
  assert.equal(callTool(s, 'add_task', { text: 'x', due: 'tomorrow' }).isError, true);
  assert.equal(callTool(s, 'list_tasks', {}).structuredContent.tasks.length, 4);
  callTool(s, 'complete_task', { id: 't1' });
  assert.equal(callTool(s, 'list_tasks', { status: 'done' }).structuredContent.tasks.length, 2);
  assert.equal(callTool(s, 'list_tasks', { status: 'all' }).structuredContent.tasks.length, 5);
  assert.equal(callTool(s, 'list_tasks', { status: 'later' }).isError, true);
});

test('unknown ids and unknown tools are tool errors, not crashes', () => {
  const s = seed();
  assert.match(text(callTool(s, 'open_note', { id: 'n99' })), /No note with id n99/);
  assert.match(text(callTool(s, 'complete_task', { id: 't99' })), /No task/);
  assert.equal(callTool(s, 'fly_away', {}).isError, true);
});

test('get_overview counts notes and open tasks', () => {
  const state = seed();
  const overview = callTool(state, 'get_overview');
  const { latest, ...counts } = overview.structuredContent;
  assert.deepEqual(counts, { notes: 12, openTasks: 3 });
  // The model is handed the structured part, not the text: what the text lists, the structured part must carry.
  assert.deepEqual(latest, state.notes.slice(-3).reverse().map((n) => ({ id: n.id, title: n.title })));
  for (const n of latest) assert.match(text(overview), new RegExp(`${n.id} ${n.title}`));
  // One note per line: run together, the last title and the next id read as one.
  assert.ok(text(overview).endsWith(latest.map((n) => `- ${n.id} ${n.title}`).join('\n')));
  assert.deepEqual(callTool(emptyState(), 'get_overview').structuredContent, { notes: 0, openTasks: 0, latest: [] });
  assert.match(text(callTool(emptyState(), 'get_overview')), /\(none\)/);
});

test('JSON-RPC: initialize, tools/list, unknown method, notifications', () => {
  const q = createQuill();
  assert.equal(q.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }).result.serverInfo.name, 'quill');
  assert.equal(q.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' }).result.tools.length, TOOLS.length);
  assert.equal(q.handle({ jsonrpc: '2.0', id: 3, method: 'nope' }).error.code, -32601);
  assert.equal(q.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.deepEqual(q.handle({ jsonrpc: '2.0', id: 4, method: 'ping' }).result, {});
});

const P = 'io.modelcontextprotocol/';
const modern = (method, params = {}, version = '2026-07-28') => ({ jsonrpc: '2.0', id: 9, method,
  params: { ...params, _meta: { [`${P}protocolVersion`]: version, [`${P}clientCapabilities`]: {} } } });

test('initialize answers with a version Quill speaks, never with one it was only asked for', () => {
  const asked = (protocolVersion) => createQuill().handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion } }).result.protocolVersion;
  assert.equal(asked('2025-06-18'), '2025-06-18');
  assert.equal(asked('2025-11-25'), '2025-11-25');
  for (const unknown of ['2099-01-01', '2026-07-28', undefined]) assert.equal(asked(unknown), '2025-11-25', String(unknown));
});

test('MCP 2026-07-28: no handshake, and every result carries the fields a client of that version needs', () => {
  const q = createQuill();
  const found = q.handle(modern('server/discover')).result;
  assert.deepEqual([found.resultType, found.supportedVersions, found.capabilities, found.cacheScope], ['complete', ['2026-07-28'], { tools: {} }, 'public']);
  assert.ok(Number.isInteger(found.ttlMs) && found.ttlMs >= 0);
  assert.match(found.instructions, /get_overview first/);
  assert.equal(found._meta[`${P}serverInfo`].name, 'quill');
  const list = q.handle(modern('tools/list')).result;
  assert.deepEqual([list.resultType, list.cacheScope, list.tools.length], ['complete', 'public', TOOLS.length]);
  assert.ok(Number.isInteger(list.ttlMs));
  const saved = q.handle(modern('tools/call', { name: 'add_note', arguments: { title: 'Kettle', body: 'Descale.' } })).result;
  assert.deepEqual([saved.resultType, saved.structuredContent, saved.ttlMs], ['complete', { id: 'n1' }, undefined]);
  for (const gone of ['initialize', 'ping']) assert.equal(q.handle(modern(gone)).error.code, -32601, gone);
});

test('MCP 2026-07-28: a version Quill does not speak and a request without its fields are refused, and nothing is saved', () => {
  const q = createQuill();
  const call = { name: 'add_note', arguments: { title: 'Kettle', body: 'Descale.' } };
  const { error } = q.handle(modern('tools/call', call, '2099-01-01'));
  assert.deepEqual([error.code, error.data], [-32022, { supported: ['2026-07-28', '2025-11-25', '2025-06-18'], requested: '2099-01-01' }]);
  const incomplete = modern('tools/call', call);
  delete incomplete.params._meta[`${P}clientCapabilities`];
  assert.equal(q.handle(incomplete).error.code, -32602);
  assert.equal(q.state.notes.length, 0);
});

test('every write tool exists, and only get_overview is always loaded', () => {
  const names = TOOLS.map((t) => t.name);
  for (const w of WRITE_TOOLS) assert.ok(names.includes(w), w);
  assert.deepEqual(TOOLS.filter((t) => t._meta?.['anthropic/alwaysLoad']).map((t) => t.name), ['get_overview']);
});
