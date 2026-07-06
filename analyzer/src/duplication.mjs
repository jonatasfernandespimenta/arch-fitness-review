import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);

const MIN_LINES = 5;
const MIN_TOKENS = 40;

// jscpd@5 is a Rust-based CLI with no programmatic JS API (unlike jscpd@3/4).
// We drive it as a subprocess: write a JSON report to a scratch dir, then
// parse it. Its own CLI chatter (summary line, tips) goes to a captured
// stdout/stderr, not ours, so it never pollutes our output.
export async function computeDuplication(dir) {
  const jscpdBin = require.resolve('jscpd/run-jscpd.js');
  const outDir = await mkdtemp(join(tmpdir(), 'jscpd-report-'));
  try {
    await execFileAsync(process.execPath, [
      jscpdBin,
      dir,
      '--reporters', 'json',
      '--output', outDir,
      '--no-gitignore',
      '--ignore', '**/node_modules/**',
      '--min-lines', String(MIN_LINES),
      '--min-tokens', String(MIN_TOKENS),
      '--silent',
      '--no-tips',
    ]);

    const raw = await readFile(join(outDir, 'jscpd-report.json'), 'utf8');
    const report = JSON.parse(raw);
    const duplicates = report.duplicates ?? [];

    return duplicates.map((d) => ({
      files: [normalize(d.firstFile.name), normalize(d.secondFile.name)],
      lines: d.lines,
    }));
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}

function normalize(p) {
  return p.split('\\').join('/');
}
