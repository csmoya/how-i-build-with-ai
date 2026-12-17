import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { run } from '../src/commands/english.mjs';
import { findings, isSpanishComment, wordsOf } from '../src/code/english.mjs';
import { sink, tempProject } from './helpers.mjs';

test('a Spanish name fails, the same text inside quotes does not', () => {
  const found = findings("const nombreCliente = 'nombre del cliente';\nexport function buscarNotas(q) { return q; }\n");
  assert.deepEqual(found.map((f) => [f.what, f.words]), [['nombreCliente', ['nombre', 'cliente']], ['buscarNotas', ['buscar', 'notas']]]);
  assert.deepEqual(findings("const clientName = 'nombre del cliente';"), []);
});

test('English homographs and English comments that quote Spanish pass', () => {
  assert.deepEqual(findings('const decision = error ? persona : canal; // the canal and the cargo'), []);
  assert.equal(isSpanishComment('// `# language: es` gives Escenario / Cuando, so a model written in Spanish reads as Spanish'), false);
  assert.equal(isSpanishComment('// Devuelve las notas que tiene la tarea'), true);
  assert.equal(isSpanishComment('// Una nota sin título'), true);
});

test('regular expressions and template strings are content', () => {
  assert.deepEqual(findings('const re = /para (la|el) tarea/i;\nconst t = `cuando ${clientName} sale`;'), []);
  assert.deepEqual(findings('const nombre = 1;\nconst t = `x ${nombre} y`;').map((f) => f.what), ['nombre']);
});

test('Python: names and comments and docstrings are read, strings are not', () => {
  const py = 'def tareas_de_hoy(lista):\n    """Devuelve las tareas que vencen hoy."""\n    # the quoted words are content\n    return "para hoy" in lista\n';
  assert.deepEqual(findings(py, { python: true }).map((f) => [f.kind, f.what.slice(0, 25)]),
    [['name', 'tareas_de_hoy'], ['name', 'lista'], ['comment', 'Devuelve las tareas que v']]);
});

test('camelCase, snake_case and SCREAMING_CASE split into words', () => {
  assert.deepEqual(wordsOf('UMBRAL_SELECCION'), ['umbral', 'seleccion']);
  assert.deepEqual(wordsOf('parseHTTPRespuesta2'), ['parse', 'http', 'respuesta']);
});

test('a new Spanish name fails; the baseline accepts what is there; renaming it is reported', async () => {
  const { config, root } = tempProject({ 'src/a.mjs': 'export const notas = 1;\n', 'src/vendor/b.mjs': 'export const fichas = 1;\n' }, { exclude: ['src/vendor'], english: { allow: ['Quill'] } });
  const s = sink();
  assert.equal(await run([], { config, out: s.out }), 1);
  assert.match(s.text(), /NEW in Spanish: src\/a\.mjs:1 name notas \(notas\)/);
  assert.doesNotMatch(s.text(), /vendor/);
  assert.equal(await run(['--fix-baseline'], { config, out: sink().out }), 0);
  assert.equal(await run([], { config, out: sink().out }), 0);
  writeFileSync(`${root}/src/a.mjs`, 'export const notes = 1;\nexport const tareas = 2;\n');
  const after = sink();
  assert.equal(await run([], { config, out: after.out }), 1);
  assert.match(after.text(), /tareas/);
  assert.match(after.text(), /1 renamed: --fix-baseline/);
});

test('allow keeps a meant word, and nothing to read is "could not measure"', async () => {
  const { config } = tempProject({ 'src/a.mjs': 'export const marcaQuill = 1;\n' }, { english: { allow: ['marca'] } });
  assert.equal(await run([], { config, out: sink().out }), 0);
  const empty = tempProject({ 'docs/a.md': '# nada\n' }, {});
  assert.equal(await run([], { config: empty.config, out: sink().out }), 2);
});

test('this repository is in English', async () => {
  const { loadConfig } = await import('../src/config.mjs');
  const config = loadConfig({ cwd: new URL('..', import.meta.url).pathname });
  const s = sink();
  assert.equal(await run([], { config, out: s.out }), 0, s.text());
});
