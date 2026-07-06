import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNumstat } from '../churn.mjs';

test('parseNumstat counts commits per file', () => {
  const out = [
    '3\t1\tsrc/a.ts',
    '0\t0\tsrc/b.ts',
    '',
    '5\t2\tsrc/a.ts',   // a.ts touched again
  ].join('\n');
  const counts = parseNumstat(out);
  assert.equal(counts['src/a.ts'], 2);
  assert.equal(counts['src/b.ts'], 1);
});

test('parseNumstat ignores binary (-) lines', () => {
  const counts = parseNumstat('-\t-\timage.png');
  assert.equal(counts['image.png'], 1);
});
