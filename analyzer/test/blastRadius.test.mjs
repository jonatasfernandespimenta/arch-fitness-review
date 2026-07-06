import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeBlastRadius } from '../src/blastRadius.mjs';

test('computeBlastRadius counts transitive dependents', () => {
  // c depends on b, b depends on a  => a has 2 dependents (b, c)
  const graph = { 'a.ts': [], 'b.ts': ['a.ts'], 'c.ts': ['b.ts'] };
  const r = computeBlastRadius(graph, ['a.ts']);
  assert.deepEqual(r, [{ file: 'a.ts', dependents: 2 }]);
});

test('computeBlastRadius handles unknown file', () => {
  assert.deepEqual(computeBlastRadius({}, ['x.ts']), [{ file: 'x.ts', dependents: 0 }]);
});

test('computeBlastRadius excludes origin from two-node cycle', () => {
  // a -> b, b -> a: a has only b as dependent (not itself)
  const graph = { 'a.ts': ['b.ts'], 'b.ts': ['a.ts'] };
  const r = computeBlastRadius(graph, ['a.ts']);
  assert.deepEqual(r, [{ file: 'a.ts', dependents: 1 }]);
});

test('computeBlastRadius excludes self-loop', () => {
  // a -> a: a has 0 dependents (itself is not counted)
  const graph = { 'a.ts': ['a.ts'] };
  const r = computeBlastRadius(graph, ['a.ts']);
  assert.deepEqual(r, [{ file: 'a.ts', dependents: 0 }]);
});
