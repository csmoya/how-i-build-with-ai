import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { listFunctions, decisionWeight } from '../src/code/functions.mjs';

const sample = readFileSync(new URL('./fixtures/sample.mjs', import.meta.url), 'utf8');
const byName = (src) => Object.fromEntries(listFunctions(src).map((f) => [f.name, f]));

test('complexity counts if, &&, ||, ??, ?: and nothing else in a straight function', () => {
  const fns = byName(sample);
  assert.equal(fns.simple.complexity, 1);
  assert.equal(fns.branchy.complexity, 7);
});

test('loops, non-default cases, logical assignment and catch count; nested functions do not', () => {
  const fns = byName(sample);
  assert.equal(fns.looped.complexity, 6);
  assert.equal(fns['looped/anonymous'].complexity, 1);
});

test('functions carry the line span the coverage is matched against', () => {
  const fns = byName(sample);
  assert.deepEqual([fns.branchy.line, fns.branchy.endLine], [4, 8]);
});

test('names come from declarations, variables, object keys, class methods and assignments', () => {
  const src = `const a = () => 1;
const o = { b() {}, 'c-d': function () {} };
class K { e() {} static f = () => {} }
exports.g = function () {};
[1].map(function () {});
export default function () {}`;
  assert.deepEqual(listFunctions(src).map((f) => f.name), ['a', 'b', 'c-d', 'e', 'f', 'g', '(anonymous)', '(anonymous)']);
});

test('a hashbang line does not break parsing', () => {
  assert.equal(listFunctions('#!/usr/bin/env node\nfunction x() {}').length, 1);
});

test('decisionWeight: default case 0, plain assignment 0', () => {
  assert.equal(decisionWeight({ type: 'SwitchCase', test: null }), 0);
  assert.equal(decisionWeight({ type: 'AssignmentExpression', operator: '=' }), 0);
  assert.equal(decisionWeight({ type: 'AssignmentExpression', operator: '??=' }), 1);
});
