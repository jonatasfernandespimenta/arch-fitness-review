import { cruise } from 'dependency-cruiser';
import { relative, isAbsolute, join } from 'node:path';
import { realpathSync } from 'node:fs';
import { buildForbiddenRules } from './config.mjs';

function safeReal(p) { try { return realpathSync(p); } catch { return p; } }

export async function analyzeDependencies(dir, config) {
  // dependency-cruiser (via enhanced-resolve) resolves symlinks internally,
  // then relativizes source/resolved paths against whatever `baseDir` it was
  // given. If `baseDir` isn't itself canonical (e.g. macOS tmpdir()'s
  // /var -> /private/var symlink), the resolver's realpath'd absolute path
  // and the non-canonical baseDir diverge at the filesystem root, and
  // dependency-cruiser bakes an already-mangled `../../private/var/...`
  // relative string into its output (sometimes even emitting duplicate
  // module entries for the same physical file: one clean, one mangled).
  // That happens before we ever see the result, so re-relativizing after
  // the fact can't undo it — the base passed to cruise() itself must be
  // canonical.
  const base = safeReal(dir);
  const { output } = await cruise(
    ['.'],
    {
      metrics: true,
      validate: true,
      exclude: { path: 'node_modules' },
      doNotFollow: { path: 'node_modules' },
      ruleSet: { forbidden: buildForbiddenRules(config) },
      enhancedResolveOptions: { extensions: ['.ts', '.tsx', '.js', '.jsx'] },
      baseDir: base,
    },
  );
  const rel = (p) => {
    const abs = isAbsolute(p) ? safeReal(p) : safeReal(join(base, p));
    return relative(base, abs).split('\\').join('/');
  };

  const modules = [];
  const graph = {};
  const cycleSet = [];
  for (const m of output.modules) {
    const source = rel(m.source);
    const deps = m.dependencies.map(d => rel(d.resolved));
    graph[source] = deps;
    const ce = m.dependencies.length;
    const ca = (m.dependents ?? []).length;
    const instability = typeof m.instability === 'number'
      ? m.instability
      : (ca + ce === 0 ? 0 : ce / (ca + ce));
    modules.push({ source, ca, ce, instability });
    for (const d of m.dependencies) {
      if (d.circular && Array.isArray(d.cycle)) {
        cycleSet.push(d.cycle.map(step => rel(typeof step === 'string' ? step : step.name)));
      }
    }
  }

  const boundaryViolations = (output.summary.violations ?? [])
    .filter(v => v.rule?.name?.startsWith('layer-'))
    .map(v => ({ from: rel(v.from), to: rel(v.to), rule: v.rule.name }));

  return { modules, cycles: dedupeCycles(cycleSet), boundaryViolations, graph };
}

function dedupeCycles(cycles) {
  const seen = new Set();
  const out = [];
  for (const c of cycles) {
    const key = [...c].sort().join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c);
  }
  return out;
}
