import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeMainSequence } from '../src/mainSequence.mjs';

test('mergeMainSequence adds abstractness and distance', () => {
  const modules = [{ source: 'src/a.ts', ca: 0, ce: 2, instability: 1 }];
  const abstractness = new Map([['src/a.ts', 0]]);
  const [m] = mergeMainSequence(modules, abstractness);
  assert.equal(m.abstractness, 0);
  assert.equal(m.distance, 0); // |0 + 1 - 1| = 0, on the main sequence
});

test('mergeMainSequence flags zone of uselessness', () => {
  const modules = [{ source: 'x.ts', ca: 0, ce: 1, instability: 1 }];
  const [m] = mergeMainSequence(modules, new Map([['x.ts', 1]]));
  assert.equal(m.distance, 1); // |1 + 1 - 1| = 1, far from the line
});
