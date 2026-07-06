import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadProject, computeAbstractness } from '../src/ast.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures/abstract');

test('computeAbstractness = abstract / (abstract + concrete) per file', () => {
  const map = computeAbstractness(loadProject(FIX), FIX);
  assert.ok(Math.abs(map.get('src/repo.ts') - 2 / 3) < 1e-9);
});
