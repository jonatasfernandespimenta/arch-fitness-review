import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeDelta } from '../delta.mjs';

const base = {
  functions: [
    { file: 'src/o.ts', name: 'process', cc: 7, loc: 10, params: 1, signature: 'process()' },
    { file: 'src/q.ts', name: 'computeTotal', cc: 2, loc: 5, params: 1, signature: 'computeTotal(x)' },
  ],
  modules: [{ source: 'src/o.ts', instability: 0.3, abstractness: 0, distance: 0.7 }],
  cohesion: [{ class: 'O', file: 'src/o.ts', lcom4: 1 }],
  cycles: [], boundaryViolations: [], duplication: [], blastRadius: [], conascence: [], files: [],
};
const head = {
  functions: [
    { file: 'src/o.ts', name: 'process', cc: 16, loc: 30, params: 1, signature: 'process()' },
    { file: 'src/p.ts', name: 'calculateTotalPrice', cc: 2, loc: 5, params: 1, signature: 'calculateTotalPrice(x)' },
    { file: 'src/q.ts', name: 'computeTotal', cc: 2, loc: 5, params: 1, signature: 'computeTotal(x)' },
  ],  // computeTotal unchanged, process increased, calculateTotalPrice is new
  modules: [{ source: 'src/o.ts', instability: 0.8, abstractness: 0, distance: 0.2 }],
  cohesion: [{ class: 'O', file: 'src/o.ts', lcom4: 3 }],
  cycles: [['a','b','a']], boundaryViolations: [{ from: 'src/domain/x.ts', to: 'src/infra/y.ts', rule: 'layer-domain' }],
  duplication: [{ files: ['src/p.ts','src/q.ts'], lines: 5 }], blastRadius: [{ file: 'src/o.ts', dependents: 4 }],
  conascence: [], files: [],
};

test('computeDelta surfaces CC increase, new cycle, cohesion drop, instability rise', () => {
  const d = computeDelta({ base, head, churn: { 'src/o.ts': 34 }, changed: ['src/o.ts', 'src/p.ts', 'src/q.ts'] });
  assert.deepEqual(d.complexity.increased[0], { file: 'src/o.ts', name: 'process', before: 7, after: 16 });
  assert.equal(d.cycles.new.length, 1);
  assert.equal(d.cohesion.worsened[0].after, 3);
  assert.equal(d.coupling.instabilityIncreased[0].after, 0.8);
  assert.ok(d.hotspots.some(h => h.file === 'src/o.ts' && h.churn === 34));
});

test('computeDelta shortlists a new function against a pre-existing token-similar one', () => {
  const d = computeDelta({ base, head, changed: ['src/p.ts', 'src/q.ts'] });
  const entry = d.semanticDupShortlist.find(s => s.new.name === 'calculateTotalPrice');
  assert.ok(entry, 'new function shortlisted');
  assert.ok(entry.candidates.some(c => c.name === 'computeTotal'), 'pre-existing token-similar candidate found');
  assert.ok(!d.semanticDupShortlist.some(s => s.new.name === 'computeTotal'), 'existing function is not treated as new');
});

test('computeDelta does not pair two new functions with each other', () => {
  const b = { ...base, functions: [{ file: 'src/o.ts', name: 'process', cc: 7, loc: 10, params: 1, signature: 'process()' }] };
  const h = { ...head, functions: [
    { file: 'src/p.ts', name: 'calculateTotalPrice', cc: 2, loc: 5, params: 1, signature: 'calculateTotalPrice(x)' },
    { file: 'src/q.ts', name: 'computeTotalAmount', cc: 2, loc: 5, params: 1, signature: 'computeTotalAmount(x)' },
  ] };
  const d = computeDelta({ base: b, head: h, changed: ['src/p.ts', 'src/q.ts'] });
  assert.equal(d.semanticDupShortlist.length, 0);
});
