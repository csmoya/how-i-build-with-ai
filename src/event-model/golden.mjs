// Golden promises as tests. A project's test file calls goldenTests(model, CASES, { test, fresh }): one node:test per
// promise marked golden, named after what it promises, plus one test that the promises and the cases match one to one.
// A case gets a fresh context (whatever `fresh` returns: an empty store, a client) and the promise itself.
import assert from 'node:assert/strict';
import { goldenSpecs } from './model.mjs';

const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);
export const goldenName = (spec) => `golden ${spec.id}: given ${lower(spec.given)}, when ${lower(spec.when)}, then ${lower(spec.then)}`;

export function goldenTests(model, cases, { test, fresh = () => ({}) }) {
  const specs = goldenSpecs(model);
  test('event model: every golden promise has a case and every case a promise', () => {
    assert.deepEqual(Object.keys(cases).sort(), specs.map((s) => s.id).sort());
  });
  for (const spec of specs) {
    test(goldenName(spec), async () => {
      if (!cases[spec.id]) throw new Error(`No case for golden promise ${spec.id}`);
      await cases[spec.id](await fresh(), spec);
    });
  }
}
