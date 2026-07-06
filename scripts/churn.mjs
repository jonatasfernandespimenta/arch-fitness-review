import { execFileSync } from 'node:child_process';

export function parseNumstat(stdout) {
  const counts = {};
  for (const line of stdout.split('\n')) {
    const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
    if (!m) continue;
    const file = m[3].trim();
    counts[file] = (counts[file] ?? 0) + 1;
  }
  return counts;
}

export function computeChurn(repoDir, { sinceDays = 60 } = {}) {
  const stdout = execFileSync(
    'git',
    ['-C', repoDir, 'log', `--since=${sinceDays} days ago`, '--numstat', '--format='],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  return parseNumstat(stdout);
}
