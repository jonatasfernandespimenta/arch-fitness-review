import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { computeDuplication } from '../src/duplication.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures/dup');

test('computeDuplication finds the cloned block across two files', async () => {
  const dupes = await computeDuplication(FIX);
  assert.ok(dupes.length >= 1);
  assert.ok(dupes[0].files.length === 2);
  assert.ok(dupes[0].lines > 0);
});

test('computeDuplication excludes node_modules', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dup-nm-'));
  const block = `export function f(items) {\n  let s = 0;\n  for (const i of items) { s += i; }\n  if (s > 100) { s = s * 2; }\n  return s;\n}\n`;
  await mkdir(join(root, 'src'), { recursive: true });
  await mkdir(join(root, 'node_modules', 'pkg'), { recursive: true });
  await writeFile(join(root, 'src', 'a.ts'), block);
  await writeFile(join(root, 'src', 'b.ts'), block);
  await writeFile(join(root, 'node_modules', 'pkg', 'c.ts'), block);
  const dupes = await computeDuplication(root);
  // src/a.ts <-> src/b.ts is fine; NOTHING under node_modules may appear
  assert.ok(dupes.every(d => d.files.every(f => !f.includes('node_modules'))),
    `node_modules leaked into results: ${JSON.stringify(dupes)}`);
});
