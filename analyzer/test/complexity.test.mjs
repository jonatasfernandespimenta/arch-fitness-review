import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadProject, computeComplexity } from '../src/ast.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures/complex');

test('computeComplexity reports CC, loc, params, signature per function', () => {
  const project = loadProject(FIX);
  const { functions, files } = computeComplexity(project, FIX);
  const classify = functions.find(f => f.name === 'classify');
  assert.equal(classify.cc, 8);
  assert.equal(classify.params, 2);
  assert.equal(classify.file, 'src/order.ts');
  assert.match(classify.signature, /classify\(/);
  const noop = functions.find(f => f.name === 'noop');
  assert.equal(noop.cc, 1);
  const pick = functions.find(f => f.name === 'pick');
  assert.equal(pick.cc, 2);
  assert.equal(pick.params, 1);
  assert.equal(pick.file, 'src/order.ts');
  assert.ok(files.some(f => f.file === 'src/order.ts' && f.loc > 0));
});
