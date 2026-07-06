import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadConfig } from '../src/config.mjs';
import { analyzeDependencies } from '../src/dependencies.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures/deps');

test('analyzeDependencies detects cycle, boundary violation, coupling, graph', async () => {
  const cfg = loadConfig(FIX);
  cfg.layers = [
    { name: 'domain', path: 'src/domain', mayDependOn: [] },
    { name: 'infra', path: 'src/infra', mayDependOn: ['domain'] },
  ];
  const r = await analyzeDependencies(FIX, cfg);
  assert.ok(r.cycles.length >= 1, 'a<->b cycle found');
  assert.ok(r.boundaryViolations.some(v => v.from.includes('domain') && v.to.includes('infra')));
  const a = r.modules.find(m => m.source === 'src/a.ts');
  assert.ok(a.ce >= 1 && typeof a.instability === 'number');
  assert.ok(Array.isArray(r.graph['src/a.ts']));

  const allPaths = [
    ...r.modules.map(m => m.source),
    ...Object.keys(r.graph),
    ...Object.values(r.graph).flat(),
    ...r.cycles.flat(),
  ];
  for (const p of allPaths) {
    assert.ok(!p.startsWith('/') && !p.includes('..'), `path not repo-relative: ${p}`);
  }
});
