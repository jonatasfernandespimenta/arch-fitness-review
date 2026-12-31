#!/usr/bin/env node
// analyzer/src/index.mjs
import { writeFileSync } from 'node:fs';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.mjs';
import { loadProject, computeComplexity, computeAbstractness, computeCohesion, computeConascence } from './ast.mjs';
import { analyzeDependencies } from './dependencies.mjs';
import { mergeMainSequence } from './mainSequence.mjs';
import { computeBlastRadius } from './blastRadius.mjs';
import { computeDuplication } from './duplication.mjs';

async function safe(label, fn, fallback) {
  try { return await fn(); }
  catch (e) { console.error(`[arch-fitness] pass "${label}" failed: ${e.message}`); return fallback; }
}

export async function analyze(dir, { changed = [] } = {}) {
  const config = loadConfig(dir);
  const project = loadProject(dir);

  const { functions, files } = await safe('complexity', () => computeComplexity(project, dir), { functions: [], files: [] });
  const abstractness = await safe('abstractness', () => computeAbstractness(project, dir), new Map());
  const cohesion = await safe('cohesion', () => computeCohesion(project, dir), []);
  const conascence = await safe('conascence', () => computeConascence(project, dir), []);
  const deps = await safe('dependencies', () => analyzeDependencies(dir, config), { modules: [], cycles: [], boundaryViolations: [], graph: {} });
  const modules = await safe('mainSequence', () => mergeMainSequence(deps.modules, abstractness), []);
  const blastRadius = await safe('blastRadius', () => computeBlastRadius(deps.graph, changed), []);
  const duplication = await safe('duplication', () => computeDuplication(dir), []);

  return {
    functions, files, modules,
    cycles: deps.cycles, boundaryViolations: deps.boundaryViolations,
    cohesion, conascence, duplication, blastRadius,
  };
}

// CLI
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
  const args = process.argv.slice(2);
  const dir = args[0];
  const changedArg = valueAfterFlag(args, '--changed');
  const outArg = valueAfterFlag(args, '--out') ?? 'analysis.json';
  const changed = changedArg ? changedArg.split(',').filter(Boolean) : [];
  analyze(dir, { changed }).then((result) => {
    writeFileSync(outArg, JSON.stringify(result, null, 2));
    console.error(`[arch-fitness] wrote ${outArg}`);
  });
}

function valueAfterFlag(args, flag) {
  const i = args.indexOf(flag);
  if (i === -1 || i + 1 >= args.length) return undefined;
  return args[i + 1];
}
