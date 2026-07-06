import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadProject, computeConascence } from '../src/ast.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures/conascence');

test('computeConascence flags cross-file literal and high-arity function', () => {
  const c = computeConascence(loadProject(FIX), FIX);
  const name = c.find(x => x.kind === 'name' && x.literal === 'WAITING_APPROVAL');
  assert.ok(name, 'literal candidate present');
  assert.equal(name.files.length, 2);
  const pos = c.find(x => x.kind === 'position' && x.function === 'big');
  assert.equal(pos.params, 5);
});
