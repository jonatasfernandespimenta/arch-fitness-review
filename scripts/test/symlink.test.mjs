import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

// Skills are usually installed as a symlink to the checkout. Each CLI must
// actually run there; the old entrypoint check exited 0 without printing.
for (const script of ['scripts/run-pr.mjs', 'analyzer/src/index.mjs']) {
  test(`${script} runs when invoked through a symlink`, () => {
    const tmp = mkdtempSync(join(tmpdir(), 'arch-link-'));
    try {
      symlinkSync(ROOT, join(tmp, 'skill'), 'dir');
      const r = spawnSync(process.execPath, [join(tmp, 'skill', script)], { encoding: 'utf8', cwd: tmp });
      assert.notEqual(r.stdout + r.stderr, '');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
}
