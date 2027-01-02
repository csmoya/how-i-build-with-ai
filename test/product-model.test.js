// The product's event model as the agent hook reads it: the edges the golden cases of harness/event-model/loose-ends.js
// leave out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempProject } from './helpers.mjs';
import { productModelAtStart, productModelAtStop } from '../src/product-model.mjs';

const learning = (extra = {}) => tempProject({ 'docs/model.js': 'x' }, { learning: { model: 'docs/model.js', code: ['src', 'lib/'], outside: ['src/trial'], ...extra } }).config;

test('with no learning.model nothing is said about a model, at the start or the end', () => {
  const { config } = tempProject({}, {});
  assert.equal(productModelAtStart(config, true), '');
  assert.equal(productModelAtStop(config, ['src/a.mjs']), '');
});

test('a learning.model that does not exist is said, and no order is given for a model that is not there', () => {
  const said = productModelAtStart(learning({ model: 'docs/gone.js' }), true);
  assert.match(said, /docs\/gone\.js[^\n]*does not exist/);
  assert.doesNotMatch(said, /starts with its promise/);
});

test('the end of a turn counts only the product code: folders, not prefixes, and never learning.outside', () => {
  const config = learning();
  assert.match(productModelAtStop(config, ['src/a.mjs', 'lib/b.mjs', 'srcs/c.mjs', 'src/trial/d.mjs']), /2 files in src, lib\//);
  assert.equal(productModelAtStop(config, ['src/trial/d.mjs', 'test/a.test.js']), '');
});

test('a turn that changed the model too is not asked about it', () => {
  assert.equal(productModelAtStop(learning(), ['src/a.mjs', 'docs/model.js']), '');
});
