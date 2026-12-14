import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createToolSearch, scoreWord, toolDocument } from '../src/discovery/scorer.mjs';
import { measure, lostQueries, hitRates } from '../src/discovery/evaluate.mjs';
import { parseToolSearchStream } from '../src/discovery/claude-stream.mjs';
import { scoreReal, fingerprint } from '../src/discovery/real.mjs';
import { run } from '../src/commands/discovery.mjs';
import { describeLoss } from '../src/discovery/gate.mjs';
import { loadConfig } from '../src/config.mjs';
import { TOOLS } from '../example/src/tools.mjs';
import { sink, tempProject } from './helpers.mjs';

const tool = (name, description = '', meta) => ({ name, description, ...(meta ? { _meta: meta } : {}) });

test('a whole name part is worth 12 twice (part and name), a part inside a name 6 + 4', () => {
  const doc = toolDocument(tool('add_note'), 'quill');
  assert.equal(scoreWord(doc, 'note', 0), 12 + 4);
  assert.equal(scoreWord(doc, 'add_note', 0), 0 + 12);
  assert.equal(scoreWord(doc, 'quill', 0), 12 + 12);
  assert.equal(scoreWord(doc, 'not', 0), 6 + 4);
});

test('a hint word is worth 4, a description word 2, with no term frequency', () => {
  const doc = toolDocument(tool('x', 'jot jot jot down', { 'anthropic/searchHint': 'jot' }), 's');
  assert.equal(scoreWord(doc, 'jot', 0), 4 + 2);
  assert.equal(scoreWord(doc, 'down', 0), 2);
  assert.equal(scoreWord(doc, 'jo', 0), 0);
});

test('the +3 for a joined-name substring only fires while nothing else has scored', () => {
  const doc = toolDocument(tool('list_tasks'), 'srv');
  assert.equal(scoreWord(doc, 'st t', 0), 3);
  assert.equal(scoreWord(doc, 'st t', 5), 0);
});

test('the server name scores in every tool, so it never separates them', () => {
  const search = createToolSearch([tool('a_b'), tool('c_d')], 'notes');
  assert.deepEqual(search('notes').map((r) => r.score), [24, 24]);
});

test('always-loaded tools are not searchable and count as found', () => {
  const tools = [tool('core', '', { 'anthropic/alwaysLoad': true }), tool('other', 'core things')];
  assert.deepEqual(createToolSearch(tools, 's')('core').map((r) => r.name), ['other']);
  const [r] = measure(tools, [{ q: 'core', expected: ['core'] }], 's');
  assert.equal(r.pos, 0);
});

test('lostQueries includes queries removed from the file; hitRates splits by language', () => {
  const results = [{ q: 'a', pos: 0, lang: 'en' }, { q: 'b', pos: -1, lang: 'es' }];
  assert.deepEqual(lostQueries(results, ['a', 'b', 'gone']), ['b', 'gone']);
  assert.deepEqual(hitRates(results).total, { n: 2, at1: 1, at5: 1 });
  assert.deepEqual(hitRates(results).es, { n: 1, at1: 0, at5: 0 });
});

test('parseToolSearchStream pairs each ToolSearch query with the server tools it returned, in order', () => {
  const stream = [
    { message: { content: [{ type: 'tool_use', id: 'u1', name: 'ToolSearch', input: { query: 'save a note' } }] } },
    { message: { content: [{ type: 'tool_result', tool_use_id: 'u1', content: [{ type: 'tool_reference', tool_name: 'mcp__quill__add_note' }, { type: 'tool_reference', tool_name: 'Bash' }, { type: 'tool_reference', tool_name: 'mcp__quill__open_note' }] }] } },
    { message: { content: [{ type: 'tool_use', id: 'u2', name: 'ToolSearch', input: { query: 'nothing' } }] } },
    'not json',
  ].map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n');
  const byQuery = parseToolSearchStream(stream, 'quill');
  assert.deepEqual(byQuery.get('save a note'), ['add_note', 'open_note']);
  assert.deepEqual(byQuery.get('nothing'), []);
  const [r] = scoreReal([{ q: 'save a note', expected: ['open_note'] }], byQuery, TOOLS);
  assert.equal(r.pos, 1);
});

test('the fingerprint changes with what the search reads and nothing else', () => {
  const a = fingerprint([tool('x', 'one')]);
  assert.equal(fingerprint([{ ...tool('x', 'one'), inputSchema: { type: 'object' } }]), a);
  assert.notEqual(fingerprint([tool('x', 'two')]), a);
  assert.notEqual(fingerprint([tool('x', 'one', { 'anthropic/searchHint': 'h' })]), a);
});

// The gate on the example: every query Quill's baseline found is still found, using the live server's tools/list.
test('discovery gate on the example server passes', async () => {
  const config = loadConfig({ cwd: new URL('..', import.meta.url).pathname });
  const s = sink();
  assert.equal(await run([], { config, out: s.out }), 0, s.text());
});

test('a description change that loses a query fails the gate and names the tool that took its place', async () => {
  const renamed = TOOLS.map((t) => (t.name === 'complete_task' ? { ...t, name: 'close_item', _meta: {} } : t));
  const root = new URL('..', import.meta.url).pathname;
  const { config } = tempProject({ 'tools.json': { tools: renamed } }, {
    server: { name: 'quill' }, discovery: { toolsFile: 'tools.json', queries: `${root}example/harness/discovery/queries.jsonl`, baseline: `${root}example/harness/discovery/baseline.json` } });
  const s = sink();
  assert.equal(await run([], { config, out: s.out }), 1);
  assert.match(s.text(), /lost: "mark task done" -> add_task/);
});

// The trap the gate exists for, kept as a file anyone can run from a checkout (example/harness/discovery/tidier-tools.json):
// a tidier add_note loses the user's own words ("write", "remember") and two Spanish hints win two queries back, so
// hit@5 stays at 14/17. A gate on the total would pass; this one names each loss.
test('a flat total can hide two lost queries: the gate fails on each one and says nothing scores', async () => {
  const config = loadConfig({ cwd: new URL('..', import.meta.url).pathname });
  const s = sink();
  assert.equal(await run(['--tools', 'example/harness/discovery/tidier-tools.json'], { config, out: s.out }), 1);
  assert.match(s.text(), /total {2}hit@1 12\/17 {2}hit@5 14\/17/);
  assert.match(s.text(), /lost: "write this down" -> no tool at all: no word of the query scores/);
  assert.match(s.text(), /lost: "remember this idea" -> no tool at all/);
  assert.match(s.text(), /2 queries that were found are now lost/);
});

test('describeLoss tells a query with no tool from one removed from the file', () => {
  assert.equal(describeLoss([{ q: 'a', top: [] }], 'a'), '"a" -> no tool at all: no word of the query scores');
  assert.equal(describeLoss([], 'a'), '"a" -> no longer in the query file');
  assert.equal(describeLoss([{ q: 'a', top: ['x', 'y', 'z', 'w'] }], 'a'), '"a" -> x, y, z');
});

test('--fix-baseline writes what is found now', async () => {
  const { config } = tempProject({ 'tools.json': [tool('add_note', 'save a note')], 'q.jsonl': '{"q":"save note","expected":["add_note"]}\n{"q":"zzz","expected":["add_note"]}\n' },
    { discovery: { toolsFile: 'tools.json', queries: 'q.jsonl', baseline: 'b.json' } });
  assert.equal(await run(['--fix-baseline'], { config, out: sink().out }), 0);
  assert.deepEqual(JSON.parse(readFileSync(config.at('b.json'), 'utf8')).found, ['save note']);
  writeFileSync(config.at('tools.json'), '[]');
  assert.equal(await run([], { config, out: sink().out }), 1);
});
