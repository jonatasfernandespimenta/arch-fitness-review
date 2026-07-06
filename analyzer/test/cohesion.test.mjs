import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadProject, computeCohesion } from '../src/ast.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures/cohesion');

test('computeCohesion reports LCOM4 = connected components of method graph', () => {
  const result = computeCohesion(loadProject(FIX), FIX);
  const split = result.find(c => c.class === 'Split');
  assert.equal(split.lcom4, 2);
  assert.equal(split.file, 'src/service.ts');
});

test('computeCohesion covers LCOM4 method-call edge (Chain)', () => {
  const result = computeCohesion(loadProject(FIX), FIX);
  const chain = result.find(c => c.class === 'Chain');
  assert.equal(chain.lcom4, 2, 'step and helper connected via call edge, tail isolated');
  assert.equal(chain.file, 'src/service.ts');
});
