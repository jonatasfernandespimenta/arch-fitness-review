import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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

test('analyzeDependencies emits repo-relative paths even under a symlinked tmpdir', async () => {
  const root = mkdtempSync(join(tmpdir(), 'deps-sym-'));
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'x.ts'), `import { y } from './y';\nexport const x = () => y;\n`);
  writeFileSync(join(root, 'src', 'y.ts'), `import { x } from './x';\nexport const y = () => x;\n`);
  const cfg = loadConfig(root);
  const r = await analyzeDependencies(root, cfg);
  const allPaths = [
    ...r.modules.map(m => m.source),
    ...Object.keys(r.graph),
    ...Object.values(r.graph).flat(),
    ...r.cycles.flat(),
  ];
  for (const p of allPaths) {
    assert.ok(!p.startsWith('/') && !p.includes('..'), `path not repo-relative: ${p}`);
  }
  // the cycle members must be the clean module names
  assert.ok(r.cycles.flat().some(p => p === 'src/x.ts' || p === 'src/y.ts'), `cycle members not normalized: ${JSON.stringify(r.cycles)}`);
});
