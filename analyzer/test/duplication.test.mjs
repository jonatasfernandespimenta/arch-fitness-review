import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { computeDuplication } from '../src/duplication.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures/dup');

test('computeDuplication finds the cloned block across two files', async () => {
  const dupes = await computeDuplication(FIX);
  assert.ok(dupes.length >= 1);
  assert.ok(dupes[0].files.length === 2);
  assert.ok(dupes[0].lines > 0);
});
