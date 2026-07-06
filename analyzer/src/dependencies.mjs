import { cruise } from 'dependency-cruiser';
import { relative, isAbsolute } from 'node:path';
import { buildForbiddenRules } from './config.mjs';

export async function analyzeDependencies(dir, config) {
  const { output } = await cruise(
    ['.'],
    {
      metrics: true,
      validate: true,
      exclude: { path: 'node_modules' },
      doNotFollow: { path: 'node_modules' },
      ruleSet: { forbidden: buildForbiddenRules(config) },
      enhancedResolveOptions: { extensions: ['.ts', '.tsx', '.js', '.jsx'] },
      baseDir: dir,
    },
  );
  const rel = (p) => {
    const r = isAbsolute(p) ? relative(dir, p) : p.replace(/^\.\//, '');
    return r.split('\\').join('/');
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
