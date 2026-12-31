#!/usr/bin/env node
// scripts/run-pr.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { analyze } from '../analyzer/src/index.mjs';
import { loadConfig } from '../analyzer/src/config.mjs';
import { computeDelta } from './delta.mjs';
import { computeChurn } from './churn.mjs';

const SRC_RE = /\.(ts|tsx|js|jsx)$/;

export function changedTsFiles(diffOutput) {
  return diffOutput.split('\n').map(s => s.trim())
    .filter(f => f.length > 0 && SRC_RE.test(f) && !f.endsWith('.d.ts'));
}

function git(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

async function main() {
  const pr = process.argv[2];
  const repoIdx = process.argv.indexOf('--repo');
  const repo = repoIdx === -1 ? process.cwd() : process.argv[repoIdx + 1];
  if (!pr) { console.error('usage: run-pr <pr-number-or-url> [--repo <dir>]'); process.exit(1); }

  // Resolve base/head via gh. Run with cwd: repo so gh infers owner/repo from
  // the repo dir — do NOT pass a directory to --repo (that flag expects OWNER/REPO).
  const meta = JSON.parse(
    execFileSync('gh', ['pr', 'view', pr, '--json', 'number,baseRefName,headRefOid,headRefName'],
      { cwd: repo, encoding: 'utf8' }).trim(),
  );
  git(repo, ['fetch', 'origin', meta.baseRefName]);
  // Fetch the PR head commit explicitly via the pull ref so headRefOid is a local
  // object even for fork PRs or heads not yet fetched into this repo.
  git(repo, ['fetch', 'origin', `pull/${meta.number}/head`]);
  // Compare against the merge-base (not the base branch tip) so unrelated
  // commits landed on the base branch after the PR was forked don't skew the delta.
  const baseSha = git(repo, ['merge-base', `origin/${meta.baseRefName}`, meta.headRefOid]).trim();
  const headSha = meta.headRefOid;
  const changed = changedTsFiles(git(repo, ['diff', '--name-only', `${baseSha}...${headSha}`]));

  console.error(`[run-pr] pr=${pr} base=${baseSha} head=${headSha} changed=${changed.length} files`);

  const work = mkdtempSync(join(tmpdir(), 'arch-fitness-'));
  const baseTree = join(work, 'base');
  const headTree = join(work, 'head');
  const created = [];
  try {
    git(repo, ['worktree', 'add', '--detach', baseTree, baseSha]); created.push(baseTree);
    git(repo, ['worktree', 'add', '--detach', headTree, headSha]); created.push(headTree);
    const base = await analyze(baseTree, { changed });
    const head = await analyze(headTree, { changed });
    const config = loadConfig(headTree);
    const churn = computeChurn(repo, { sinceDays: 60 });
    const delta = computeDelta({ base, head, churn, changed });
    const outPath = join(work, 'delta.json');
    writeFileSync(outPath, JSON.stringify({ pr, baseRefName: meta.baseRefName, headRefName: meta.headRefName, changed, config, delta }, null, 2));
    console.log(outPath);
  } finally {
    // Remove every worktree we actually created, even if analysis or the second add threw.
    for (const tree of created) {
      try { git(repo, ['worktree', 'remove', '--force', tree]); }
      catch (e) { console.error(`[run-pr] failed to remove worktree ${tree}: ${e.message}`); }
    }
  }
}

// True when this module is the process entrypoint. Compares realpath-resolved
// file URLs rather than `file://` + argv[1]: when the script is invoked through
// a symlink (e.g. ~/.claude/skills/<name> -> the checkout), Node resolves
// import.meta.url to the REAL path while argv[1] keeps the symlinked one, so a
// naive comparison is false and main() silently never runs — exit 0, no output.
function isEntrypoint(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return metaUrl === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}

if (isEntrypoint(import.meta.url)) {
  main().catch((e) => { console.error(`[run-pr] ${e?.message ?? e}`); process.exit(1); });
}
