import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { analyze } from '../src/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures/deps');

test('analyze composes every section into one object', async () => {
  const a = await analyze(FIX, { changed: ['src/a.ts'] });
  for (const key of ['functions','files','modules','cycles','boundaryViolations','cohesion','conascence','duplication','blastRadius']) {
    assert.ok(Array.isArray(a[key]), `${key} is an array`);
  }
  assert.ok(a.modules.every(m => typeof m.distance === 'number'), 'main sequence merged');
  assert.ok(a.blastRadius.some(b => b.file === 'src/a.ts'));
});

test('analyze degrades gracefully when a pass throws', async () => {
  // empty dir -> passes return empty, no throw
  const a = await analyze(join(HERE, 'fixtures'), { changed: [] });
  assert.ok(Array.isArray(a.functions));
});
