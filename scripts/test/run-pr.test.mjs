import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changedTsFiles } from '../run-pr.mjs';

test('changedTsFiles keeps TS/JS source, drops others and .d.ts', () => {
  const out = ['src/a.ts', 'src/b.tsx', 'README.md', 'types/x.d.ts', 'src/c.js'].join('\n');
  assert.deepEqual(changedTsFiles(out), ['src/a.ts', 'src/b.tsx', 'src/c.js']);
});

test('changedTsFiles handles empty diff output', () => {
  assert.deepEqual(changedTsFiles(''), []);
});

test('changedTsFiles drops .jsx.d.ts-like and blank lines', () => {
  const out = ['', 'src/a.jsx', '  ', 'src/b.d.ts'].join('\n');
  assert.deepEqual(changedTsFiles(out), ['src/a.jsx']);
});
