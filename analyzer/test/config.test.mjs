import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, buildForbiddenRules } from '../src/config.mjs';

test('loadConfig returns defaults when no file present', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
  const cfg = loadConfig(dir);
  assert.equal(cfg.thresholds.maxCyclomaticComplexity, 10);
  assert.equal(cfg.mainSequence.warnDistanceAbove, 0.4);
  assert.deepEqual(cfg.layers, []);
});

test('loadConfig merges user file over defaults', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
  writeFileSync(join(dir, 'arch-fitness.config.json'), JSON.stringify({
    thresholds: { maxCyclomaticComplexity: 5 },
    layers: [{ name: 'domain', path: 'src/domain', mayDependOn: [] }],
  }));
  const cfg = loadConfig(dir);
  assert.equal(cfg.thresholds.maxCyclomaticComplexity, 5);
  assert.equal(cfg.thresholds.maxFunctionLength, 80); // default preserved
  assert.equal(cfg.layers.length, 1);
});

test('buildForbiddenRules always includes no-circular', () => {
  const rules = buildForbiddenRules(loadConfig(mkdtempSync(join(tmpdir(), 'cfg-'))));
  assert.ok(rules.some(r => r.name === 'no-circular'));
});

test('buildForbiddenRules adds a layer rule per disallowed edge', () => {
  const cfg = loadConfig(mkdtempSync(join(tmpdir(), 'cfg-')));
  cfg.layers = [
    { name: 'domain', path: 'src/domain', mayDependOn: [] },
    { name: 'infra', path: 'src/infra', mayDependOn: ['domain'] },
  ];
  const rules = buildForbiddenRules(cfg);
  // domain may not depend on infra
  assert.ok(rules.some(r => r.name === 'layer-domain'));
});
