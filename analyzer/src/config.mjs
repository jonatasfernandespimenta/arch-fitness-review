import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const DEFAULTS = {
  layers: [],
  thresholds: { maxCyclomaticComplexity: 10, maxFunctionLength: 80, maxNewDependencyCycles: 0 },
  mainSequence: { warnDistanceAbove: 0.4, failDistanceAbove: 0.7 },
  coupling: { warnInstabilityIncreaseAbove: 0.2 },
};

export function loadConfig(dir) {
  let user = {};
  try {
    user = JSON.parse(readFileSync(join(dir, 'arch-fitness.config.json'), 'utf8'));
  } catch { /* absent or invalid -> defaults */ }
  return {
    layers: user.layers ?? DEFAULTS.layers,
    thresholds: { ...DEFAULTS.thresholds, ...(user.thresholds ?? {}) },
    mainSequence: { ...DEFAULTS.mainSequence, ...(user.mainSequence ?? {}) },
    coupling: { ...DEFAULTS.coupling, ...(user.coupling ?? {}) },
  };
}

// Build dependency-cruiser forbidden rules from config.
export function buildForbiddenRules(config) {
  const rules = [
    { name: 'no-circular', severity: 'warn', from: {}, to: { circular: true } },
  ];
  const byName = new Map(config.layers.map(l => [l.name, l]));
  for (const layer of config.layers) {
    const allowed = new Set(layer.mayDependOn);
    const forbiddenPaths = config.layers
      .filter(other => other.name !== layer.name && !allowed.has(other.name))
      .map(other => escapePath(other.path));
    if (forbiddenPaths.length === 0) continue;
    rules.push({
      name: `layer-${layer.name}`,
      severity: 'error',
      from: { path: `^${escapePath(layer.path)}` },
      to: { path: `^(${forbiddenPaths.join('|')})` },
    });
  }
  return rules;
}

function escapePath(p) {
  return p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
