// The static demo (docs/index.html) carries copies: Quill's tools, queries and baseline, a variant file, the search
// model and the delete rule. Pages serves docs/ alone and a page opened from disk cannot import ES modules, so the
// copies are on purpose; these tests make sure they say exactly what the repository says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { TOOLS } from '../example/src/tools.mjs';
import { readJsonl } from '../src/jsonl.mjs';
import { measure, lostQueries, hitRates } from '../src/discovery/evaluate.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(`${ROOT}${p}`, 'utf8');

function demo() {
  const window = {};
  runInNewContext(`${read('docs/demo/quill-data.js')}\n${read('docs/demo/search.js')}`, { window });
  return { data: window.OHC_QUILL, search: window.OHC_SEARCH };
}

const visible = (tools) => tools.map(({ name, description, _meta }) => ({ name, description, ...(_meta ? { _meta } : {}) }));
const plain = (x) => JSON.parse(JSON.stringify(x));

// The demo applies a variant as { tool: { description?, hint? } } on top of the shipped tools.
function applyVariant(tools, changes) {
  return tools.map((t) => {
    const c = changes[t.name];
    if (!c) return t;
    return { ...t, ...(c.description !== undefined ? { description: c.description } : {}),
      ...(c.hint !== undefined ? { _meta: { ...t._meta, 'anthropic/searchHint': c.hint } } : {}) };
  });
}

test('the demo data is Quill as shipped: tools, queries and baseline', () => {
  const { data } = demo();
  assert.equal(data.server, JSON.parse(read('harness.config.json')).server.name);
  assert.deepEqual(plain(data.tools), plain(visible(TOOLS)));
  assert.deepEqual(plain(data.queries), readJsonl(`${ROOT}example/harness/discovery/queries.jsonl`));
  assert.deepEqual(plain(data.baseline), JSON.parse(read('example/harness/discovery/baseline.json')).found);
});

test('the demo\'s regression is the repository\'s tidier-tools.json', () => {
  const { data } = demo();
  const file = JSON.parse(read('example/harness/discovery/tidier-tools.json')).tools;
  assert.deepEqual(plain(applyVariant(data.tools, data.variants.tidier)), plain(visible(file)));
});

test('the browser search ranks exactly like src/discovery, on every preset and on hand-made edits', () => {
  const { data, search } = demo();
  const queries = plain(data.queries);
  const lists = {
    shipped: data.tools,
    tidier: applyVariant(data.tools, data.variants.tidier),
    spanish: applyVariant(data.tools, data.variants.spanish),
    noHints: data.tools.map(({ _meta, ...t }) => ({ ...t, ...(_meta?.['anthropic/alwaysLoad'] ? { _meta } : {}) })),
    renamed: data.tools.map((t) => (t.name === 'complete_task' ? { ...t, name: 'close_item', _meta: {} } : t)),
    loud: data.tools.map((t) => ({ ...t, description: `${t.description} NOTE note Notes quill_task. a.b` })),
  };
  for (const [name, tools] of Object.entries(lists)) {
    const mine = plain(search.measure(plain(tools), queries, data.server));
    const theirs = measure(plain(tools), queries, data.server);
    assert.deepEqual(mine, theirs, name);
    assert.deepEqual(plain(search.hitRates(mine)), hitRates(theirs), name);
    assert.deepEqual(plain(search.lostQueries(mine, data.baseline)), lostQueries(theirs, plain(data.baseline)), name);
  }
});

test('what the demo shows: shipped passes with Spanish at 0/3, the regression fails on two queries, the proposal loses nothing', () => {
  const { data, search } = demo();
  const run = (tools) => {
    const r = search.measure(tools, data.queries, data.server);
    return { lost: plain(search.lostQueries(r, data.baseline)), rates: plain(search.hitRates(r)) };
  };
  const shipped = run(data.tools);
  assert.deepEqual([shipped.lost, shipped.rates.es.at5, shipped.rates.total.at5], [[], 0, 14]);
  const tidier = run(applyVariant(data.tools, data.variants.tidier));
  assert.deepEqual([tidier.lost, tidier.rates.total.at5], [['write this down', 'remember this idea'], 14]);
  const spanish = run(applyVariant(data.tools, data.variants.spanish));
  assert.deepEqual([spanish.lost, spanish.rates.es.at5, spanish.rates.total.at5], [[], 3, 17]);
});

test('the demo\'s delete rule and case are the ones in the repository', () => {
  const app = read('docs/demo/app.js');
  assert.match(read('example/src/quill.mjs'), /if \(confirm !== true\) return reply\(/);
  assert.match(app, /shipped: function \(confirm\) \{ return confirm !== true; \}/);
  assert.match(read('example/test/event-model.test.js'), /tool\('remove_note', \{ id, confirm: 'yes' \}\);\n\s+assert\.deepEqual\(state\.notes\.map\(\(n\) => n\.id\), \[id\]\);/);
  assert.match(app, /removeNote\(notes, \{ id: 'n1', confirm: 'yes' \}, rule\)/);
});

// A minimal stand-in for the browser: the elements of index.html that app.js touches, with values, checked state,
// text and listeners. Enough to press the page's buttons and read what it says.
function fakePage() {
  const html = read('docs/index.html');
  const make = (/** @type {any} */ attrs = {}) => ({ ...attrs, value: attrs.value ?? '', checked: Boolean(attrs.checked), className: '', textContent: '',
    children: [], listeners: {}, attrs: {},
    appendChild(c) { this.children.push(c); return c; },
    setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k] ?? attrs[k]; },
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
    fire(type) { for (const fn of this.listeners[type] ?? []) fn(); },
    scrollIntoView() {}, focus() {} });
  const byId = new Map([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => [m[1], make()]));
  const radios = [...html.matchAll(/<input type="radio" name="(\w+)" value="(\w+)"( checked)?/g)].map((m) => make({ name: m[1], value: m[2], checked: Boolean(m[3]) }));
  const presets = [...html.matchAll(/data-preset="(\w+)"/g)].map((m) => make({ 'data-preset': m[1] }));
  const select = byId.get('tool');
  Object.defineProperty(select, 'value', { get() { return (select.children.find((o) => o.selected) ?? select.children[0]).value; }, set(v) { select.children.forEach((o) => { o.selected = o.value === v; }); } });
  const document = {
    getElementById: (id) => byId.get(id),
    createElement: () => make(),
    querySelectorAll: (sel) => (sel === '[data-preset]' ? presets : radios.filter((r) => sel.includes(`name="${r.name}"`))),
    querySelector: (sel) => radios.find((r) => sel.includes(`name="${r.name}"`) && r.checked),
  };
  const window = { matchMedia: () => ({ matches: true }) };
  runInNewContext(`${read('docs/demo/quill-data.js')}\n${read('docs/demo/search.js')}\n${read('docs/demo/app.js')}`, { window, document });
  const radio = (name, value) => radios.find((r) => r.name === name && r.value === value);
  const check = (name, value) => { radios.filter((r) => r.name === name).forEach((r) => { r.checked = r.value === value; }); radio(name, value).fire('change'); };
  return { byId, radio, check, presets, text: (id) => byId.get(id).textContent };
}

test('Quill displays readable actions in the results, selector and editor', () => {
  const page = fakePage();
  const select = page.byId.get('tool');
  const rows = page.byId.get('queries').children;
  assert.equal(rows[0].children[3].textContent, 'Save a note · Delete a note · Read a note');
  for (const option of select.children) {
    select.value = option.value;
    select.fire('change');
    assert.ok(option.textContent);
    assert.doesNotMatch(option.textContent + page.byId.get('description').value, /[a-z]_[a-z]/);
  }
  for (const row of rows) assert.doesNotMatch(row.children[3].textContent, /[a-z]_[a-z]/);
});

test('pressing the demo: break the contract, read the gate, restore it; break the delete rule and watch the case fail', () => {
  const page = fakePage();
  assert.equal(page.text('verdict-text'), 'Discovery gate: every query in the baseline is still found.');
  assert.equal(page.text('verdict-code'), 'exit code 0');
  page.check('preset', 'tidier');
  assert.equal(page.text('verdict-text'), 'Discovery gate: 2 queries that were found are now lost.');
  assert.equal(page.text('verdict-code'), 'exit code 1');
  assert.equal(page.text('cli'), 'node bin/ohc.mjs discovery --tools example/harness/discovery/tidier-tools.json');
  page.byId.get('restore').fire('click');
  assert.equal(page.text('verdict-code'), 'exit code 0');
  assert.equal(page.radio('preset', 'shipped').checked, true);

  page.byId.get('hint').value = 'save note';
  page.byId.get('description').value = 'Save a new note.';
  page.byId.get('hint').fire('input');
  assert.match(page.text('verdict-text'), /2 queries that were found are now lost/);
  assert.match(page.text('cli'), /exists only on this page/);
  page.presets.find((b) => b.getAttribute('data-preset') === 'spanish').fire('click');
  assert.equal(page.text('verdict-code'), 'exit code 0');

  assert.match(page.text('case-line'), /^✔ golden remove\.truthy-is-no/);
  page.check('rule', 'broken');
  assert.match(page.text('case-line'), /^✖ golden remove\.truthy-is-no/);
  assert.match(page.text('case-detail'), /Expected notes \[n1\], got \[\]/);
  page.check('rule', 'shipped');
  assert.match(page.text('case-line'), /^✔/);
});

test('the demo page labels each kind of evidence', () => {
  const html = read('docs/index.html');
  for (const label of ['Recorded result', 'Runs on this page', 'Reproduce from a checkout', 'Simulated usage']) assert.ok(html.includes(label), label);
  assert.match(html, /It is not Claude Code, it calls no model, and nothing\s+leaves this page/);
});
