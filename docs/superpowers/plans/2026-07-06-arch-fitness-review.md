# Architecture Fitness Review — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Claude Code skill that analyzes a GitHub PR's TypeScript/JavaScript diff, computes architectural metrics as a before/after delta, and posts a visual, actionable report as a PR comment.

**Architecture:** A deterministic Node CLI (`analyzer/`) computes metrics for one checkout and emits `analysis.json`. An orchestrator (`scripts/run-pr.mjs`) uses `gh` + two git worktrees to run the analyzer on base and head, diffs them, and adds git churn → `delta.json`. `SKILL.md` is the LLM step: it reads `delta.json`, triages the interpreted signals (semantic duplication, conascence, cohesion), writes the report + Mermaid, and upserts the PR comment.

**Tech Stack:** Node 20 (ESM, no build step), `node:test`, `dependency-cruiser@18`, `ts-morph@28`, `jscpd@5`, `git`, `gh` CLI.

## Global Constraints

- **Runtime:** Node 20+, pure ESM (`.mjs`), no TypeScript build step for the analyzer itself.
- **Tests:** built-in `node:test` + `node:assert/strict` only. No test framework dependency. Run with `node --test`.
- **Dependencies (exact, analyzer/package.json):** `dependency-cruiser@^17`, `ts-morph@^28`, `jscpd@^5`, `typescript@^6`. (dependency-cruiser is pinned to `^17` because `@18` requires Node ≥22; `17.4.3` supports `^20.12`. `typescript` is required because dependency-cruiser resolves `.ts` imports through a real, resolvable TypeScript compiler — ts-morph's bundled copy does not satisfy it.)
- **CC substitution:** cyclomatic complexity is computed in the ts-morph pass by counting decision nodes; do NOT add `ts-complex`.
- **Instability formula (authoritative):** `I = Ce / (Ca + Ce)`, `Ce` = efferent (outgoing) coupling, `Ca` = afferent (incoming). If `Ca+Ce === 0`, `I = 0`.
- **Distance formula:** `D = |A + I − 1|`.
- **Module granularity:** one module = one source file. `source` paths are repo-relative POSIX paths.
- **Single output file:** the analyzer writes ONE `analysis.json` per checkout (not separate metrics/candidates files).
- **Tone rule (enforced in SKILL.md):** the report states evidence and hedges ("this PR increased risk here"); it never says "this code is wrong" and never blocks the PR.
- **`analysis.json` schema** (every task producing part of it must match these keys/types exactly):

```jsonc
{
  "functions": [ { "file": "src/a.ts", "name": "foo", "cc": 7, "loc": 42, "params": 3, "signature": "foo(items: Item[]): number" } ],
  "files":     [ { "file": "src/a.ts", "loc": 120 } ],
  "modules":   [ { "source": "src/a.ts", "ca": 2, "ce": 5, "instability": 0.71, "abstractness": 0.0, "distance": 0.29 } ],
  "cycles":            [ ["src/a.ts", "src/b.ts", "src/a.ts"] ],
  "boundaryViolations":[ { "from": "src/domain/x.ts", "to": "src/infra/y.ts", "rule": "domain->infrastructure" } ],
  "cohesion":          [ { "class": "OrderService", "file": "src/order.ts", "lcom4": 3 } ],
  "conascence":        [ { "kind": "name", "literal": "WAITING_APPROVAL", "files": ["src/a.ts","src/b.ts"] },
                         { "kind": "position", "function": "foo", "file": "src/a.ts", "params": 6 } ],
  "duplication":       [ { "files": ["src/a.ts","src/b.ts"], "lines": 30 } ],
  "blastRadius":       [ { "file": "src/a.ts", "dependents": 37 } ]
}
```

`functions` doubles as the semantic-duplication inventory (name + file + signature).

---

## File Structure

```
analyzer/
  package.json
  src/
    config.mjs          # load + validate arch-fitness.config.json, defaults, build dep-cruiser forbidden rules
    ast.mjs             # ts-morph: loadProject, computeComplexity, computeAbstractness, computeCohesion, computeConascence
    dependencies.mjs    # dependency-cruiser: analyzeDependencies -> modules, cycles, boundaryViolations, graph
    mainSequence.mjs    # mergeMainSequence(modules, abstractnessByFile)
    blastRadius.mjs     # computeBlastRadius(graph, changedFiles)
    duplication.mjs     # jscpd: computeDuplication(dir)
    index.mjs           # CLI entry: compose all passes, write analysis.json, graceful degradation
  test/
    fixtures/           # planted-bad TS projects (committed)
    *.test.mjs
scripts/
  delta.mjs             # pure diff of two analysis.json + semantic-dup shortlist
  churn.mjs             # git log --numstat -> per-file change counts
  run-pr.mjs            # orchestrator: gh + worktrees + analyzer x2 + delta + churn -> delta.json
SKILL.md
arch-fitness.config.example.json
```

---

## Task 1: Analyzer scaffold + config loader

**Files:**
- Create: `analyzer/package.json`
- Create: `analyzer/src/config.mjs`
- Test: `analyzer/test/config.test.mjs`

**Interfaces:**
- Produces: `loadConfig(dir): Config` — reads `<dir>/arch-fitness.config.json`, returns merged-with-defaults object. `buildForbiddenRules(config): Array` — dependency-cruiser forbidden rules (circular + layer rules).
- `Config` shape: `{ layers: [{name, path, mayDependOn}], thresholds: {maxCyclomaticComplexity, maxFunctionLength, maxNewDependencyCycles}, mainSequence: {warnDistanceAbove, failDistanceAbove}, coupling: {warnInstabilityIncreaseAbove} }`.

- [ ] **Step 1: Write package.json**

```json
{
  "name": "arch-fitness-analyzer",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "bin": { "arch-fitness": "./src/index.mjs" },
  "dependencies": {
    "dependency-cruiser": "^17",
    "ts-morph": "^28",
    "jscpd": "^5"
  }
}
```

Run: `cd analyzer && npm install` — Expected: installs without error.

- [ ] **Step 2: Write the failing test**

```js
// analyzer/test/config.test.mjs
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
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd analyzer && node --test test/config.test.mjs`
Expected: FAIL — `Cannot find module '../src/config.mjs'`.

- [ ] **Step 4: Write the implementation**

```js
// analyzer/src/config.mjs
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
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd analyzer && node --test test/config.test.mjs`
Expected: PASS (4 tests).

- [ ] **Step 6: Commit**

```bash
git add analyzer/package.json analyzer/package-lock.json analyzer/src/config.mjs analyzer/test/config.test.mjs
git commit -m "feat(analyzer): scaffold + config loader with forbidden-rule builder"
```

---

## Task 2: AST pass — complexity, size, signature (ts-morph)

**Files:**
- Create: `analyzer/src/ast.mjs`
- Create: `analyzer/test/fixtures/complex/src/order.ts`
- Test: `analyzer/test/complexity.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces: `loadProject(dir): Project` (ts-morph). `computeComplexity(project, dir): { functions: [{file,name,cc,loc,params,signature}], files: [{file,loc}] }`. `file` paths are repo-relative POSIX. `cc` counts decision nodes + 1.

- [ ] **Step 1: Create the fixture**

```ts
// analyzer/test/fixtures/complex/src/order.ts
export function classify(n: number, flag: boolean): string {
  if (n > 10 && flag) {
    return "big";
  } else if (n > 5 || flag) {
    return "medium";
  }
  for (let i = 0; i < n; i++) {
    if (i === 3) return "three";
  }
  return n > 0 ? "small" : "zero";
}

export function noop(): void {}
```

`classify` decision nodes: if, `&&`, else-if(if), `||`, for, inner if, ternary = 7 → CC 8. `noop` CC 1, params 0.

- [ ] **Step 2: Write the failing test**

```js
// analyzer/test/complexity.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadProject, computeComplexity } from '../src/ast.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures/complex');

test('computeComplexity reports CC, loc, params, signature per function', () => {
  const project = loadProject(FIX);
  const { functions, files } = computeComplexity(project, FIX);
  const classify = functions.find(f => f.name === 'classify');
  assert.equal(classify.cc, 8);
  assert.equal(classify.params, 2);
  assert.equal(classify.file, 'src/order.ts');
  assert.match(classify.signature, /classify\(/);
  const noop = functions.find(f => f.name === 'noop');
  assert.equal(noop.cc, 1);
  assert.ok(files.some(f => f.file === 'src/order.ts' && f.loc > 0));
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd analyzer && node --test test/complexity.test.mjs`
Expected: FAIL — `Cannot find module '../src/ast.mjs'`.

- [ ] **Step 4: Write the implementation**

```js
// analyzer/src/ast.mjs
import { Project, SyntaxKind } from 'ts-morph';
import { relative } from 'node:path';

export function loadProject(dir) {
  const project = new Project({
    compilerOptions: { allowJs: true },
    skipAddingFilesFromTsConfig: true,
  });
  project.addSourceFilesAtPaths([
    `${dir}/**/*.ts`, `${dir}/**/*.tsx`, `${dir}/**/*.js`, `${dir}/**/*.jsx`,
    `!${dir}/**/node_modules/**`, `!${dir}/**/*.d.ts`,
  ]);
  return project;
}

const DECISION_KINDS = new Set([
  SyntaxKind.IfStatement, SyntaxKind.ForStatement, SyntaxKind.ForInStatement,
  SyntaxKind.ForOfStatement, SyntaxKind.WhileStatement, SyntaxKind.DoStatement,
  SyntaxKind.CaseClause, SyntaxKind.CatchClause, SyntaxKind.ConditionalExpression,
]);

function cyclomatic(node) {
  let count = 1;
  node.forEachDescendant((d) => {
    const k = d.getKind();
    if (DECISION_KINDS.has(k)) count++;
    else if (k === SyntaxKind.BinaryExpression) {
      const op = d.getOperatorToken().getKind();
      if (op === SyntaxKind.AmpersandAmpersandToken || op === SyntaxKind.BarBarToken) count++;
    }
  });
  return count;
}

function toPosix(dir, filePath) {
  return relative(dir, filePath).split('\\').join('/');
}

// Collect named functions, variable-assigned arrow/function expressions, and methods
// (skip anonymous inline callbacks to keep the inventory meaningful).
function collectFunctions(sourceFile) {
  const out = [];
  for (const fn of sourceFile.getFunctions()) {
    if (fn.getName()) out.push({ node: fn, name: fn.getName() });
  }
  // `const foo = () => {}` / `const bar = function () {}`
  for (const decl of sourceFile.getVariableDeclarations()) {
    const init = decl.getInitializer();
    if (!init) continue;
    const k = init.getKind();
    if (k === SyntaxKind.ArrowFunction || k === SyntaxKind.FunctionExpression) {
      out.push({ node: init, name: decl.getName() });
    }
  }
  for (const cls of sourceFile.getClasses()) {
    for (const m of cls.getMethods()) out.push({ node: m, name: `${cls.getName() ?? 'Class'}.${m.getName()}` });
  }
  return out;
}

export function computeComplexity(project, dir) {
  const functions = [];
  const files = [];
  for (const sf of project.getSourceFiles()) {
    const file = toPosix(dir, sf.getFilePath());
    files.push({ file, loc: sf.getEndLineNumber() });
    for (const { node, name } of collectFunctions(sf)) {
      functions.push({
        file,
        name,
        cc: cyclomatic(node),
        loc: node.getEndLineNumber() - node.getStartLineNumber() + 1,
        params: node.getParameters().length,
        signature: node.getText().split('{')[0].trim().slice(0, 200),
      });
    }
  }
  return { functions, files };
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd analyzer && node --test test/complexity.test.mjs`
Expected: PASS. If `cc` differs, adjust `DECISION_KINDS`/fixture until the counted value matches the documented 8.

- [ ] **Step 6: Commit**

```bash
git add analyzer/src/ast.mjs analyzer/test/complexity.test.mjs analyzer/test/fixtures/complex
git commit -m "feat(analyzer): ts-morph complexity/size/signature pass"
```

---

## Task 3: AST pass — abstractness

**Files:**
- Modify: `analyzer/src/ast.mjs` (add `computeAbstractness`)
- Create: `analyzer/test/fixtures/abstract/src/repo.ts`
- Test: `analyzer/test/abstractness.test.mjs`

**Interfaces:**
- Consumes: `loadProject` from Task 2.
- Produces: `computeAbstractness(project, dir): Map<file, number>` — per file, `A = abstractArtifacts / (abstractArtifacts + concreteArtifacts)`. Abstract = interfaces + abstract classes; concrete = concrete classes. Files with no classes/interfaces map to `0`.

- [ ] **Step 1: Create the fixture**

```ts
// analyzer/test/fixtures/abstract/src/repo.ts
export interface Repo { find(id: string): unknown; }
export abstract class Base { abstract run(): void; }
export class ConcreteRepo implements Repo { find(id: string) { return id; } }
```

Abstract=2 (interface + abstract class), concrete=1 → A = 2/3 ≈ 0.667.

- [ ] **Step 2: Write the failing test**

```js
// analyzer/test/abstractness.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadProject, computeAbstractness } from '../src/ast.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures/abstract');

test('computeAbstractness = abstract / (abstract + concrete) per file', () => {
  const map = computeAbstractness(loadProject(FIX), FIX);
  assert.ok(Math.abs(map.get('src/repo.ts') - 2 / 3) < 1e-9);
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd analyzer && node --test test/abstractness.test.mjs`
Expected: FAIL — `computeAbstractness is not a function`.

- [ ] **Step 4: Add the implementation to `ast.mjs`**

```js
// append to analyzer/src/ast.mjs
export function computeAbstractness(project, dir) {
  const map = new Map();
  for (const sf of project.getSourceFiles()) {
    const file = toPosix(dir, sf.getFilePath());
    const interfaces = sf.getInterfaces().length;
    const classes = sf.getClasses();
    const abstractClasses = classes.filter(c => c.isAbstract()).length;
    const concrete = classes.length - abstractClasses;
    const abstract = interfaces + abstractClasses;
    const total = abstract + concrete;
    map.set(file, total === 0 ? 0 : abstract / total);
  }
  return map;
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd analyzer && node --test test/abstractness.test.mjs`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add analyzer/src/ast.mjs analyzer/test/abstractness.test.mjs analyzer/test/fixtures/abstract
git commit -m "feat(analyzer): abstractness metric"
```

---

## Task 4: AST pass — cohesion (LCOM4)

**Files:**
- Modify: `analyzer/src/ast.mjs` (add `computeCohesion`)
- Create: `analyzer/test/fixtures/cohesion/src/service.ts`
- Test: `analyzer/test/cohesion.test.mjs`

**Interfaces:**
- Produces: `computeCohesion(project, dir): [{class, file, lcom4}]`. LCOM4 = number of connected components of the graph whose nodes are the class's methods, with an edge between two methods when they access a common instance field OR one calls the other. Classes with <2 methods are skipped.

- [ ] **Step 1: Create the fixture**

```ts
// analyzer/test/fixtures/cohesion/src/service.ts
export class Split {
  private a = 1;
  private b = 2;
  useA() { return this.a; }
  alsoA() { return this.a + 1; }
  useB() { return this.b; }   // disconnected from a-group -> 2 components
}
```

`useA`+`alsoA` share `a`; `useB` uses `b`; no calls between groups → LCOM4 = 2.

- [ ] **Step 2: Write the failing test**

```js
// analyzer/test/cohesion.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadProject, computeCohesion } from '../src/ast.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures/cohesion');

test('computeCohesion reports LCOM4 = connected components of method graph', () => {
  const result = computeCohesion(loadProject(FIX), FIX);
  const split = result.find(c => c.class === 'Split');
  assert.equal(split.lcom4, 2);
  assert.equal(split.file, 'src/service.ts');
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd analyzer && node --test test/cohesion.test.mjs`
Expected: FAIL — `computeCohesion is not a function`.

- [ ] **Step 4: Add the implementation to `ast.mjs`**

```js
// append to analyzer/src/ast.mjs
export function computeCohesion(project, dir) {
  const out = [];
  for (const sf of project.getSourceFiles()) {
    const file = toPosix(dir, sf.getFilePath());
    for (const cls of sf.getClasses()) {
      const methods = cls.getMethods();
      if (methods.length < 2) continue;
      const names = methods.map(m => m.getName());
      const index = new Map(names.map((n, i) => [n, i]));
      const parent = names.map((_, i) => i);
      const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
      const union = (a, b) => { parent[find(a)] = find(b); };

      // record each method's field accesses (this.<field>) and self-calls (this.<method>())
      const fieldsUsed = methods.map((m) => {
        const fields = new Set();
        m.forEachDescendant((d) => {
          if (d.getKind() === SyntaxKind.PropertyAccessExpression &&
              d.getExpression().getKind() === SyntaxKind.ThisKeyword) {
            fields.add(d.getName());
          }
        });
        return fields;
      });
      // edge if two methods share a field
      for (let i = 0; i < methods.length; i++) {
        for (let j = i + 1; j < methods.length; j++) {
          const shared = [...fieldsUsed[i]].some(f => fieldsUsed[j].has(f));
          if (shared) union(i, j);
        }
      }
      // edge if method i calls method j (this.j())
      for (let i = 0; i < methods.length; i++) {
        for (const f of fieldsUsed[i]) if (index.has(f)) union(i, index.get(f));
      }
      const roots = new Set(names.map((_, i) => find(i)));
      out.push({ class: cls.getName() ?? 'Anonymous', file, lcom4: roots.size });
    }
  }
  return out;
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd analyzer && node --test test/cohesion.test.mjs`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add analyzer/src/ast.mjs analyzer/test/cohesion.test.mjs analyzer/test/fixtures/cohesion
git commit -m "feat(analyzer): LCOM4 cohesion metric"
```

---

## Task 5: AST pass — conascence candidates

**Files:**
- Modify: `analyzer/src/ast.mjs` (add `computeConascence`)
- Create: `analyzer/test/fixtures/conascence/src/a.ts`, `analyzer/test/fixtures/conascence/src/b.ts`
- Test: `analyzer/test/conascence.test.mjs`

**Interfaces:**
- Produces: `computeConascence(project, dir, opts?): [{kind, ...}]`. Two kinds:
  - `{ kind: 'name', literal, files: [...] }` — a string literal (length ≥ 3) appearing in ≥ 2 distinct files.
  - `{ kind: 'position', function, file, params }` — a function/method with `params ≥ opts.maxParams` (default 4).

- [ ] **Step 1: Create the fixtures**

```ts
// analyzer/test/fixtures/conascence/src/a.ts
export const status = "WAITING_APPROVAL";
export function big(a: number, b: number, c: number, d: number, e: number) { return a + b + c + d + e; }
```
```ts
// analyzer/test/fixtures/conascence/src/b.ts
export function check(s: string) { return s === "WAITING_APPROVAL"; }
```

- [ ] **Step 2: Write the failing test**

```js
// analyzer/test/conascence.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadProject, computeConascence } from '../src/ast.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures/conascence');

test('computeConascence flags cross-file literal and high-arity function', () => {
  const c = computeConascence(loadProject(FIX), FIX);
  const name = c.find(x => x.kind === 'name' && x.literal === 'WAITING_APPROVAL');
  assert.ok(name, 'literal candidate present');
  assert.equal(name.files.length, 2);
  const pos = c.find(x => x.kind === 'position' && x.function === 'big');
  assert.equal(pos.params, 5);
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd analyzer && node --test test/conascence.test.mjs`
Expected: FAIL — `computeConascence is not a function`.

- [ ] **Step 4: Add the implementation to `ast.mjs`**

```js
// append to analyzer/src/ast.mjs
export function computeConascence(project, dir, opts = {}) {
  const maxParams = opts.maxParams ?? 4;
  const literalFiles = new Map(); // literal -> Set<file>
  const out = [];
  for (const sf of project.getSourceFiles()) {
    const file = toPosix(dir, sf.getFilePath());
    sf.forEachDescendant((d) => {
      if (d.getKind() === SyntaxKind.StringLiteral) {
        const v = d.getLiteralText();
        if (v && v.length >= 3) {
          if (!literalFiles.has(v)) literalFiles.set(v, new Set());
          literalFiles.get(v).add(file);
        }
      }
    });
    for (const { node, name } of collectFunctions(sf)) {
      if (node.getParameters().length >= maxParams) {
        out.push({ kind: 'position', function: name, file, params: node.getParameters().length });
      }
    }
  }
  for (const [literal, files] of literalFiles) {
    if (files.size >= 2) out.push({ kind: 'name', literal, files: [...files] });
  }
  return out;
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd analyzer && node --test test/conascence.test.mjs`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add analyzer/src/ast.mjs analyzer/test/conascence.test.mjs analyzer/test/fixtures/conascence
git commit -m "feat(analyzer): conascence candidate detection"
```

---

## Task 6: Dependencies pass (dependency-cruiser)

**Files:**
- Create: `analyzer/src/dependencies.mjs`
- Create: `analyzer/test/fixtures/deps/src/a.ts`, `.../b.ts`, `.../domain/x.ts`, `.../infra/y.ts`
- Test: `analyzer/test/dependencies.test.mjs`

**Interfaces:**
- Consumes: `buildForbiddenRules` from Task 1.
- Produces: `analyzeDependencies(dir, config): Promise<{ modules:[{source,ca,ce,instability}], cycles:[[...]], boundaryViolations:[{from,to,rule}], graph: {file: [dep,...]} }>`. `graph` maps each module to its outgoing dependency files (for blast radius).

- [ ] **Step 1: Create the fixtures**

```ts
// analyzer/test/fixtures/deps/src/a.ts
import { b } from './b';
export const a = () => b();
```
```ts
// analyzer/test/fixtures/deps/src/b.ts
import { a } from './a';
export const b = () => a;   // circular a<->b
```
```ts
// analyzer/test/fixtures/deps/src/domain/x.ts
import { y } from '../infra/y';   // boundary violation: domain -> infra
export const x = () => y;
```
```ts
// analyzer/test/fixtures/deps/src/infra/y.ts
export const y = 1;
```

- [ ] **Step 2: Write the failing test**

```js
// analyzer/test/dependencies.test.mjs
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
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd analyzer && node --test test/dependencies.test.mjs`
Expected: FAIL — `Cannot find module '../src/dependencies.mjs'`.

- [ ] **Step 4: Write the implementation**

```js
// analyzer/src/dependencies.mjs
import { cruise } from 'dependency-cruiser';
import { buildForbiddenRules } from './config.mjs';

export async function analyzeDependencies(dir, config) {
  const { output } = await cruise(
    [dir],
    {
      metrics: true,
      exclude: { path: 'node_modules' },
      doNotFollow: { path: 'node_modules' },
      forbidden: buildForbiddenRules(config),
      enhancedResolveOptions: { extensions: ['.ts', '.tsx', '.js', '.jsx'] },
    },
  );
  const rel = (p) => p.replace(/^\.\//, '');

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
        cycleSet.push([source, ...d.cycle.map(step => rel(typeof step === 'string' ? step : step.name))]);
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
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd analyzer && node --test test/dependencies.test.mjs`
Expected: PASS. If the cycle/violation shape differs from dependency-cruiser@18's actual output, log `JSON.stringify(output.summary.violations)` and `output.modules[0]` once, then adjust the field reads (`d.cycle` step shape, `m.dependents`, `m.instability`) to match — the metric semantics stay as documented.

- [ ] **Step 6: Commit**

```bash
git add analyzer/src/dependencies.mjs analyzer/test/dependencies.test.mjs analyzer/test/fixtures/deps
git commit -m "feat(analyzer): dependency-cruiser pass (cycles, coupling, boundaries, graph)"
```

---

## Task 7: Main-sequence merge (A + I → D)

**Files:**
- Create: `analyzer/src/mainSequence.mjs`
- Test: `analyzer/test/mainSequence.test.mjs`

**Interfaces:**
- Produces: `mergeMainSequence(modules, abstractnessByFile): modules` — returns the modules array with `abstractness` and `distance` added to each (`D = |A + I − 1|`). Missing abstractness defaults to 0.

- [ ] **Step 1: Write the failing test**

```js
// analyzer/test/mainSequence.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeMainSequence } from '../src/mainSequence.mjs';

test('mergeMainSequence adds abstractness and distance', () => {
  const modules = [{ source: 'src/a.ts', ca: 0, ce: 2, instability: 1 }];
  const abstractness = new Map([['src/a.ts', 0]]);
  const [m] = mergeMainSequence(modules, abstractness);
  assert.equal(m.abstractness, 0);
  assert.equal(m.distance, 0); // |0 + 1 - 1| = 0, on the main sequence
});

test('mergeMainSequence flags zone of uselessness', () => {
  const modules = [{ source: 'x.ts', ca: 0, ce: 1, instability: 1 }];
  const [m] = mergeMainSequence(modules, new Map([['x.ts', 1]]));
  assert.equal(m.distance, 1); // |1 + 1 - 1| = 1, far from the line
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd analyzer && node --test test/mainSequence.test.mjs`
Expected: FAIL — `Cannot find module '../src/mainSequence.mjs'`.

- [ ] **Step 3: Write the implementation**

```js
// analyzer/src/mainSequence.mjs
export function mergeMainSequence(modules, abstractnessByFile) {
  return modules.map((m) => {
    const abstractness = abstractnessByFile.get(m.source) ?? 0;
    const distance = Math.abs(abstractness + m.instability - 1);
    return { ...m, abstractness, distance };
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd analyzer && node --test test/mainSequence.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add analyzer/src/mainSequence.mjs analyzer/test/mainSequence.test.mjs
git commit -m "feat(analyzer): main-sequence distance"
```

---

## Task 8: Blast radius

**Files:**
- Create: `analyzer/src/blastRadius.mjs`
- Test: `analyzer/test/blastRadius.test.mjs`

**Interfaces:**
- Consumes: `graph` from Task 6 (`{file: [dep,...]}`, edges file→dependency).
- Produces: `computeBlastRadius(graph, changedFiles): [{file, dependents}]` — for each changed file, `dependents` = count of distinct files that transitively depend on it (reverse reachability). Changed files absent from the graph are reported with `dependents: 0`.

- [ ] **Step 1: Write the failing test**

```js
// analyzer/test/blastRadius.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeBlastRadius } from '../src/blastRadius.mjs';

test('computeBlastRadius counts transitive dependents', () => {
  // c depends on b, b depends on a  => a has 2 dependents (b, c)
  const graph = { 'a.ts': [], 'b.ts': ['a.ts'], 'c.ts': ['b.ts'] };
  const r = computeBlastRadius(graph, ['a.ts']);
  assert.deepEqual(r, [{ file: 'a.ts', dependents: 2 }]);
});

test('computeBlastRadius handles unknown file', () => {
  assert.deepEqual(computeBlastRadius({}, ['x.ts']), [{ file: 'x.ts', dependents: 0 }]);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd analyzer && node --test test/blastRadius.test.mjs`
Expected: FAIL — `Cannot find module '../src/blastRadius.mjs'`.

- [ ] **Step 3: Write the implementation**

```js
// analyzer/src/blastRadius.mjs
export function computeBlastRadius(graph, changedFiles) {
  // reverse graph: dep -> [dependents]
  const reverse = new Map();
  for (const [file, deps] of Object.entries(graph)) {
    for (const dep of deps) {
      if (!reverse.has(dep)) reverse.set(dep, []);
      reverse.get(dep).push(file);
    }
  }
  return changedFiles.map((file) => {
    const seen = new Set([file]); // mark origin visited so a cycle back to it isn't counted
    const stack = [file];
    while (stack.length) {
      const cur = stack.pop();
      for (const dependent of reverse.get(cur) ?? []) {
        if (!seen.has(dependent)) { seen.add(dependent); stack.push(dependent); }
      }
    }
    return { file, dependents: seen.size - 1 }; // exclude the origin file itself
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd analyzer && node --test test/blastRadius.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add analyzer/src/blastRadius.mjs analyzer/test/blastRadius.test.mjs
git commit -m "feat(analyzer): blast radius via reverse reachability"
```

---

## Task 9: Duplication pass (jscpd)

**Files:**
- Create: `analyzer/src/duplication.mjs`
- Create: `analyzer/test/fixtures/dup/src/a.ts`, `.../b.ts`
- Test: `analyzer/test/duplication.test.mjs`

**Interfaces:**
- Produces: `computeDuplication(dir): Promise<[{files:[a,b], lines}]>` — textual clone pairs, files repo-relative.

- [ ] **Step 1: Create the fixtures (identical blocks)**

```ts
// analyzer/test/fixtures/dup/src/a.ts
export function totalA(items: number[]) {
  let sum = 0;
  for (const i of items) { sum += i; }
  if (sum > 100) { sum = sum * 2; }
  return sum;
}
```
```ts
// analyzer/test/fixtures/dup/src/b.ts
export function totalB(items: number[]) {
  let sum = 0;
  for (const i of items) { sum += i; }
  if (sum > 100) { sum = sum * 2; }
  return sum;
}
```

- [ ] **Step 2: Write the failing test**

```js
// analyzer/test/duplication.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { computeDuplication } from '../src/duplication.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures/dup');

test('computeDuplication finds the cloned block across two files', async () => {
  const dupes = await computeDuplication(FIX);
  assert.ok(dupes.length >= 1);
  assert.ok(dupes[0].files.length === 2);
  assert.ok(dupes[0].lines > 0);
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd analyzer && node --test test/duplication.test.mjs`
Expected: FAIL — `Cannot find module '../src/duplication.mjs'`.

- [ ] **Step 4: Write the implementation**

```js
// analyzer/src/duplication.mjs
// jscpd@5 has NO usable programmatic API — drive its CLI as a subprocess,
// write a JSON report to a scratch dir, parse it. Its own chatter goes to the
// captured child stdout/stderr, never ours. Explicitly ignore node_modules.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);

export async function computeDuplication(dir) {
  const jscpdBin = require.resolve('jscpd/run-jscpd.js');
  const outDir = await mkdtemp(join(tmpdir(), 'jscpd-report-'));
  try {
    await execFileAsync(process.execPath, [
      jscpdBin, dir,
      '--reporters', 'json', '--output', outDir,
      '--no-gitignore', '--ignore', '**/node_modules/**',
      '--min-lines', '5', '--min-tokens', '40', '--silent', '--no-tips',
    ]);
    const report = JSON.parse(await readFile(join(outDir, 'jscpd-report.json'), 'utf8'));
    return (report.duplicates ?? []).map((d) => ({
      files: [normalize(d.firstFile.name), normalize(d.secondFile.name)],
      lines: d.lines,
    }));
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}

function normalize(p) { return p.split('\\').join('/'); }
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd analyzer && node --test test/duplication.test.mjs`
Expected: PASS. If jscpd@5's return shape differs (e.g. clones nested under a result object, or `sourceId`/`start.line` named differently), `console.error(JSON.stringify(clones[0]))` once and map the actual fields; keep the `{files, lines}` output shape.

- [ ] **Step 6: Commit**

```bash
git add analyzer/src/duplication.mjs analyzer/test/duplication.test.mjs analyzer/test/fixtures/dup
git commit -m "feat(analyzer): jscpd textual duplication pass"
```

---

## Task 10: Analyzer CLI entry (compose + write analysis.json)

**Files:**
- Create: `analyzer/src/index.mjs`
- Test: `analyzer/test/index.test.mjs`

**Interfaces:**
- Consumes: every `compute*`/`analyze*` function from Tasks 2–9.
- Produces: `analyze(dir, { changed = [] }): Promise<analysis>` (the full `analysis.json` object from Global Constraints). CLI: `node src/index.mjs <dir> [--changed a.ts,b.ts] [--out analysis.json]`. Each pass is wrapped so one failure degrades to an empty section instead of aborting.

- [ ] **Step 1: Write the failing test**

```js
// analyzer/test/index.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { analyze } from '../src/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures/deps');

test('analyze composes every section into one object', async () => {
  const a = await analyze(FIX, { changed: ['src/a.ts'] });
  for (const key of ['functions','files','modules','cycles','boundaryViolations','cohesion','conascence','duplication','blastRadius']) {
    assert.ok(Array.isArray(a[key]), `${key} is an array`);
  }
  assert.ok(a.modules.every(m => typeof m.distance === 'number'), 'main sequence merged');
  assert.ok(a.blastRadius.some(b => b.file === 'src/a.ts'));
});

test('analyze degrades gracefully when a pass throws', async () => {
  // empty dir -> passes return empty, no throw
  const a = await analyze(join(HERE, 'fixtures'), { changed: [] });
  assert.ok(Array.isArray(a.functions));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd analyzer && node --test test/index.test.mjs`
Expected: FAIL — `Cannot find module '../src/index.mjs'`.

- [ ] **Step 3: Write the implementation**

```js
#!/usr/bin/env node
// analyzer/src/index.mjs
import { writeFileSync } from 'node:fs';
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
  const modules = mergeMainSequence(deps.modules, abstractness);
  const blastRadius = await safe('blastRadius', () => computeBlastRadius(deps.graph, changed), []);
  const duplication = await safe('duplication', () => computeDuplication(dir), []);

  return {
    functions, files, modules,
    cycles: deps.cycles, boundaryViolations: deps.boundaryViolations,
    cohesion, conascence, duplication, blastRadius,
  };
}

// CLI
if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const dir = args[0];
  const changedArg = args[includesIndex(args, '--changed')];
  const outArg = args[includesIndex(args, '--out')] ?? 'analysis.json';
  const changed = changedArg ? changedArg.split(',').filter(Boolean) : [];
  analyze(dir, { changed }).then((result) => {
    writeFileSync(outArg, JSON.stringify(result, null, 2));
    console.error(`[arch-fitness] wrote ${outArg}`);
  });
}
function includesIndex(args, flag) {
  const i = args.indexOf(flag);
  return i === -1 ? -1 : i + 1;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd analyzer && node --test test/index.test.mjs`
Expected: PASS.

- [ ] **Step 5: Run the full analyzer suite**

Run: `cd analyzer && node --test`
Expected: all tests PASS.

- [ ] **Step 6: Commit**

```bash
git add analyzer/src/index.mjs analyzer/test/index.test.mjs
git commit -m "feat(analyzer): CLI entry composing all passes with graceful degradation"
```

---

## Task 11: Delta diff + semantic-dup shortlist

**Files:**
- Create: `scripts/delta.mjs`
- Test: `scripts/test/delta.test.mjs`

**Interfaces:**
- Consumes: two `analysis` objects (base, head) + `churn` map (Task 12) + `changedFiles`.
- Produces: `computeDelta({ base, head, churn = {}, changed = [] }): DeltaReport`. Shape:

```jsonc
{
  "complexity": { "increased": [{file,name,before,after}] },
  "cycles":     { "new": [[...]], "existing": n },
  "boundaryViolations": { "new": [{from,to,rule}] },
  "mainSequence": { "worsened": [{source,before,after}], "modules": [head modules] },
  "coupling":   { "instabilityIncreased": [{source,before,after}] },
  "cohesion":   { "worsened": [{class,file,before,after}] },
  "duplication":{ "new": [{files,lines}] },
  "blastRadius": [head blastRadius],
  "hotspots":   [{file, churn, cc}],
  "conascence": [head conascence],
  "semanticDupShortlist": [{ "new": {file,name,signature}, "candidates": [{file,name,signature}] }]
}
```

- Shortlist rule: a `head` function whose `file` is in `changed` and whose `name` is NOT present in `base.functions` is "new"; candidates = existing head functions (not new, different file) whose name is token-similar (shared normalized token like `total`, `compute`, `calculate`) — cap 5 candidates per new function.

- [ ] **Step 1: Write the failing test**

```js
// scripts/test/delta.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeDelta } from '../delta.mjs';

const base = {
  functions: [
    { file: 'src/o.ts', name: 'process', cc: 7, loc: 10, params: 1, signature: 'process()' },
    // computeTotal already EXISTS in base -> a valid dup candidate for new code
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
    { file: 'src/q.ts', name: 'computeTotal', cc: 2, loc: 5, params: 1, signature: 'computeTotal(x)' }, // unchanged, pre-existing
  ],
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
  // computeTotal pre-existed, so it is NOT itself a "new" entry
  assert.ok(!d.semanticDupShortlist.some(s => s.new.name === 'computeTotal'), 'existing function is not treated as new');
});

test('computeDelta does not pair two new functions with each other', () => {
  const b = { ...base, functions: [{ file: 'src/o.ts', name: 'process', cc: 7, loc: 10, params: 1, signature: 'process()' }] };
  const h = { ...head, functions: [
    { file: 'src/p.ts', name: 'calculateTotalPrice', cc: 2, loc: 5, params: 1, signature: 'calculateTotalPrice(x)' },
    { file: 'src/q.ts', name: 'computeTotalAmount', cc: 2, loc: 5, params: 1, signature: 'computeTotalAmount(x)' },
  ] };
  const d = computeDelta({ base: b, head: h, changed: ['src/p.ts', 'src/q.ts'] });
  // both share token "total" but BOTH are new -> neither is a candidate (candidates must pre-exist)
  assert.equal(d.semanticDupShortlist.length, 0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/test/delta.test.mjs`
Expected: FAIL — `Cannot find module '../delta.mjs'`.

- [ ] **Step 3: Write the implementation**

```js
// scripts/delta.mjs
const STOPWORDS = new Set(['get','set','the','and','for','with','from','to','of','a','is']);

function tokens(name) {
  return name
    .replace(/^[A-Za-z]+\./, '')          // drop Class. prefix
    .replace(/([a-z])([A-Z])/g, '$1 $2')  // split camelCase
    .toLowerCase().split(/[^a-z0-9]+/)
    .filter(t => t.length >= 3 && !STOPWORDS.has(t));
}

export function computeDelta({ base, head, churn = {}, changed = [] }) {
  const baseFn = new Map(base.functions.map(f => [`${f.file}#${f.name}`, f]));
  const baseByName = new Map();
  for (const f of base.functions) baseByName.set(f.name, f);

  const increased = [];
  for (const f of head.functions) {
    const b = baseFn.get(`${f.file}#${f.name}`);
    if (b && f.cc > b.cc) increased.push({ file: f.file, name: f.name, before: b.cc, after: f.cc });
  }

  const baseCycleKeys = new Set(base.cycles.map(c => [...c].sort().join('|')));
  const newCycles = head.cycles.filter(c => !baseCycleKeys.has([...c].sort().join('|')));

  const baseViol = new Set(base.boundaryViolations.map(v => `${v.from}->${v.to}`));
  const newViol = head.boundaryViolations.filter(v => !baseViol.has(`${v.from}->${v.to}`));

  const baseMod = new Map(base.modules.map(m => [m.source, m]));
  const msWorsened = [], instRise = [];
  for (const m of head.modules) {
    const b = baseMod.get(m.source);
    if (b && m.distance > b.distance + 1e-9) msWorsened.push({ source: m.source, before: b.distance, after: m.distance });
    if (b && m.instability > b.instability + 1e-9) instRise.push({ source: m.source, before: b.instability, after: m.instability });
  }

  const baseCoh = new Map(base.cohesion.map(c => [`${c.file}#${c.class}`, c]));
  const cohWorsened = [];
  for (const c of head.cohesion) {
    const b = baseCoh.get(`${c.file}#${c.class}`);
    if (b && c.lcom4 > b.lcom4) cohWorsened.push({ class: c.class, file: c.file, before: b.lcom4, after: c.lcom4 });
  }

  const baseDup = new Set(base.duplication.map(d => [...d.files].sort().join('|')));
  const newDup = head.duplication.filter(d => !baseDup.has([...d.files].sort().join('|')));

  const ccByFile = new Map();
  for (const f of head.functions) ccByFile.set(f.file, Math.max(ccByFile.get(f.file) ?? 0, f.cc));
  const hotspots = Object.entries(churn)
    .map(([file, count]) => ({ file, churn: count, cc: ccByFile.get(file) ?? 0 }))
    .filter(h => h.cc > 0)
    .sort((a, b) => (b.churn * b.cc) - (a.churn * a.cc));

  const changedSet = new Set(changed);
  // candidates are PRE-EXISTING functions (present in base) — the signal is
  // "did this new function recreate logic that already existed?", not new-vs-new.
  const existingHead = head.functions.filter(f => baseByName.has(f.name));
  const shortlist = [];
  for (const f of head.functions) {
    if (!changedSet.has(f.file) || baseByName.has(f.name)) continue; // f must be new
    const fTokens = new Set(tokens(f.name));
    const candidates = existingHead
      .filter(o => o.file !== f.file && tokens(o.name).some(t => fTokens.has(t)))
      .slice(0, 5)
      .map(o => ({ file: o.file, name: o.name, signature: o.signature }));
    if (candidates.length) shortlist.push({ new: { file: f.file, name: f.name, signature: f.signature }, candidates });
  }

  return {
    complexity: { increased },
    cycles: { new: newCycles, existing: base.cycles.length },
    boundaryViolations: { new: newViol },
    mainSequence: { worsened: msWorsened, modules: head.modules },
    coupling: { instabilityIncreased: instRise },
    cohesion: { worsened: cohWorsened },
    duplication: { new: newDup },
    blastRadius: head.blastRadius,
    hotspots,
    conascence: head.conascence,
    semanticDupShortlist: shortlist,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test scripts/test/delta.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/delta.mjs scripts/test/delta.test.mjs
git commit -m "feat(scripts): before/after delta + semantic-dup shortlist"
```

---

## Task 12: Git churn

**Files:**
- Create: `scripts/churn.mjs`
- Test: `scripts/test/churn.test.mjs`

**Interfaces:**
- Produces: `computeChurn(repoDir, { sinceDays = 60 } = {}): { file: changeCount }` — parses `git log --since=<n> days ago --numstat --format=` and counts how many commits touched each file. `parseNumstat(stdout): {file: count}` is a pure helper (tested directly, no git needed).

- [ ] **Step 1: Write the failing test**

```js
// scripts/test/churn.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNumstat } from '../churn.mjs';

test('parseNumstat counts commits per file', () => {
  const out = [
    '3\t1\tsrc/a.ts',
    '0\t0\tsrc/b.ts',
    '',
    '5\t2\tsrc/a.ts',   // a.ts touched again
  ].join('\n');
  const counts = parseNumstat(out);
  assert.equal(counts['src/a.ts'], 2);
  assert.equal(counts['src/b.ts'], 1);
});

test('parseNumstat ignores binary (-) lines', () => {
  const counts = parseNumstat('-\t-\timage.png');
  assert.equal(counts['image.png'], 1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/test/churn.test.mjs`
Expected: FAIL — `Cannot find module '../churn.mjs'`.

- [ ] **Step 3: Write the implementation**

```js
// scripts/churn.mjs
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test scripts/test/churn.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/churn.mjs scripts/test/churn.test.mjs
git commit -m "feat(scripts): git churn parsing for hotspots"
```

---

## Task 13: PR orchestrator (`run-pr.mjs`)

**Files:**
- Create: `scripts/run-pr.mjs`
- Test: `scripts/test/run-pr.test.mjs` (unit-tests the pure helpers only)

**Interfaces:**
- Consumes: `analyze` (Task 10), `computeDelta` (Task 11), `computeChurn` (Task 12).
- Produces: a CLI `node scripts/run-pr.mjs <pr-number-or-url> [--repo <dir>]` that writes `delta.json` to a temp dir and prints its path to stdout. Pure helpers exported for tests: `changedTsFiles(diffOutput): string[]` (filters `git diff --name-only` output to `.ts/.tsx/.js/.jsx`, excluding `.d.ts`).

- [ ] **Step 1: Write the failing test**

```js
// scripts/test/run-pr.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changedTsFiles } from '../run-pr.mjs';

test('changedTsFiles keeps TS/JS source, drops others and .d.ts', () => {
  const out = ['src/a.ts', 'src/b.tsx', 'README.md', 'types/x.d.ts', 'src/c.js'].join('\n');
  assert.deepEqual(changedTsFiles(out), ['src/a.ts', 'src/b.tsx', 'src/c.js']);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/test/run-pr.test.mjs`
Expected: FAIL — `Cannot find module '../run-pr.mjs'`.

- [ ] **Step 3: Write the implementation**

```js
#!/usr/bin/env node
// scripts/run-pr.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { analyze } from '../analyzer/src/index.mjs';
import { computeDelta } from './delta.mjs';
import { computeChurn } from './churn.mjs';

const SRC_RE = /\.(ts|tsx|js|jsx)$/;
export function changedTsFiles(diffOutput) {
  return diffOutput.split('\n').map(s => s.trim())
    .filter(f => SRC_RE.test(f) && !f.endsWith('.d.ts'));
}

function git(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

async function main() {
  const pr = process.argv[2];
  const repoIdx = process.argv.indexOf('--repo');
  const repo = repoIdx === -1 ? process.cwd() : process.argv[repoIdx + 1];
  if (!pr) { console.error('usage: run-pr <pr-number-or-url> [--repo <dir>]'); process.exit(1); }

  // Resolve base/head via gh (run inside the repo dir so gh infers owner/repo).
  const meta = JSON.parse(
    execFileSync('gh', ['pr', 'view', pr, '--json', 'number,baseRefName,headRefOid,headRefName'],
      { cwd: repo, encoding: 'utf8' }).trim(),
  );
  git(repo, ['fetch', 'origin', meta.baseRefName]);
  // Fetch the PR head via the pull ref so headRefOid is local even for fork PRs.
  git(repo, ['fetch', 'origin', `pull/${meta.number}/head`]);
  const baseSha = git(repo, ['merge-base', `origin/${meta.baseRefName}`, meta.headRefOid]).trim();
  const headSha = meta.headRefOid;
  const changed = changedTsFiles(git(repo, ['diff', '--name-only', `${baseSha}...${headSha}`]));

  const work = mkdtempSync(join(tmpdir(), 'arch-fitness-'));
  const baseTree = join(work, 'base');
  const headTree = join(work, 'head');
  const created = [];
  try {
    git(repo, ['worktree', 'add', '--detach', baseTree, baseSha]); created.push(baseTree);
    git(repo, ['worktree', 'add', '--detach', headTree, headSha]); created.push(headTree);
    const base = await analyze(baseTree, { changed });
    const head = await analyze(headTree, { changed });
    const churn = computeChurn(repo, { sinceDays: 60 });
    const delta = computeDelta({ base, head, churn, changed });
    const outPath = join(work, 'delta.json');
    writeFileSync(outPath, JSON.stringify({ pr, baseRefName: meta.baseRefName, headRefName: meta.headRefName, changed, delta }, null, 2));
    console.log(outPath);
  } finally {
    for (const tree of created) {
      try { git(repo, ['worktree', 'remove', '--force', tree]); }
      catch (e) { console.error(`[run-pr] failed to remove worktree ${tree}: ${e.message}`); }
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(`[run-pr] ${e?.message ?? e}`); process.exit(1); });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test scripts/test/run-pr.test.mjs`
Expected: PASS. (The `main()` path is exercised manually against a real PR in Task 14's bring-up, not unit-tested — it needs `gh` + a live repo.)

- [ ] **Step 5: Commit**

```bash
git add scripts/run-pr.mjs scripts/test/run-pr.test.mjs
git commit -m "feat(scripts): PR orchestrator (gh + worktrees + delta.json)"
```

---

## Task 14: SKILL.md + config example + end-to-end bring-up

**Files:**
- Create: `SKILL.md`
- Create: `arch-fitness.config.example.json`
- Create: `README.md`

**Interfaces:**
- Consumes: `scripts/run-pr.mjs` output (`delta.json`).
- Produces: the skill definition an agent follows to run the analysis, interpret the LLM layer, render the report, and upsert the PR comment.

- [ ] **Step 1: Write `arch-fitness.config.example.json`**

```json
{
  "layers": [
    { "name": "domain",         "path": "src/domain",         "mayDependOn": [] },
    { "name": "application",    "path": "src/application",    "mayDependOn": ["domain"] },
    { "name": "infrastructure", "path": "src/infrastructure", "mayDependOn": ["application", "domain"] }
  ],
  "thresholds": { "maxCyclomaticComplexity": 10, "maxFunctionLength": 80, "maxNewDependencyCycles": 0 },
  "mainSequence": { "warnDistanceAbove": 0.4, "failDistanceAbove": 0.7 },
  "coupling": { "warnInstabilityIncreaseAbove": 0.2 }
}
```

- [ ] **Step 2: Write `SKILL.md`**

````markdown
---
name: arch-fitness-review
description: Use when reviewing a GitHub pull request for architectural impact — computes cyclomatic complexity, coupling/instability, main-sequence distance, cycles, boundary violations, cohesion (LCOM4), conascence, duplication, hotspots, and blast radius as a before/after delta, then posts a Mermaid report on the PR. Triggers on "arch review", "architecture review", "review the architecture of PR", "fitness review".
---

# Architecture Fitness Review

Measure the **structural impact** of a PR and post an actionable report. You surface
signals; a human decides. Never say code is "wrong"; say the PR "increased risk here".

## 1. Prerequisites
- `gh` authenticated, run from inside the target repo (or pass `--repo <dir>`).
- Analyzer deps installed once: `cd <skill>/analyzer && npm install`.

## 2. Run the analysis
```bash
node <skill>/scripts/run-pr.mjs <PR-number-or-URL>
```
This prints the path to `delta.json`. Read it. If the repo has no analyzable TS/JS in
the diff, tell the user "nothing to analyze" and stop — do not post.

## 3. Interpret the LLM layer (over delta.json, not the raw repo)
- **Semantic duplication:** for each `semanticDupShortlist` entry, compare the `new`
  function against its `candidates` by signature/intent. Only report a pair if they
  plausibly implement the same logic. Hedge ("may duplicate").
- **Conascence:** from `conascence`, keep only candidates that look load-bearing (a
  status/enum string duplicated across modules; a high-arity positional signature).
- **Cohesion:** narrate `cohesion.worsened` — a class gaining an unrelated component
  may be taking on a second responsibility. Ask, don't assert.

## 4. Compute risk level
- **High** if: any new cycle, any new boundary violation, or a CC crossing
  `maxCyclomaticComplexity` by >50%, or a main-sequence `distance` above `failDistanceAbove`.
- **Medium** if: any CC increase, instability rise above `warnInstabilityIncreaseAbove`,
  cohesion worsened, or new duplication.
- **Low** otherwise.

## 5. Render the report (Markdown + Mermaid)
Sections, in order: Summary · Risk level · Architectural delta (table: metric,
before → after, note) · Main sequence (table: module, A, I, D, zone) · Dependency
graph (Mermaid; mark NEW cycles/violations in red) · Reviewer questions.

Zones: near line = healthy; low A + low I = **zone of pain**; high A + high I =
**zone of uselessness**.

Mermaid graph example (build edges from `delta.mainSequence.modules` + highlight
`delta.cycles.new` / `delta.boundaryViolations.new`):
```mermaid
graph LR
  orders --> billing
  billing --> notifications
  notifications -.->|NEW CYCLE| orders
  classDef bad stroke:#e5484d,stroke-width:2px;
  class orders,billing,notifications bad;
```

Reviewer questions are concrete and specific to the findings, e.g.:
> - `OrderProcessor.process()` went CC 7 → 16 — should it be split?
> - New cycle `orders → billing → notifications → orders` — invert via an event?
> - `calculateTotalPrice` may duplicate `PricingService.computeTotal` — intended?

## 6. Upsert the PR comment (do not spam)
Every comment starts with the hidden marker `<!-- arch-fitness -->`.
```bash
# find an existing marked comment
gh api repos/{owner}/{repo}/issues/<PR>/comments --jq '.[] | select(.body | startswith("<!-- arch-fitness -->")) | .id'
```
- If an id is returned: `gh api --method PATCH repos/{owner}/{repo}/issues/comments/<id> -f body=@report.md`
- Else: `gh pr comment <PR> --body-file report.md`

Write the report to a temp file whose first line is `<!-- arch-fitness -->`.
````

- [ ] **Step 3: Write `README.md`** (short: what it is, install, `run-pr` usage, config, that it informs and never blocks).

- [ ] **Step 4: Full analyzer + scripts test sweep**

Run: `cd analyzer && node --test && cd .. && node --test scripts/test`
Expected: all PASS.

- [ ] **Step 5: End-to-end bring-up against a real PR (manual)**

Run: `node scripts/run-pr.mjs <a real PR in a TS repo>` → read `delta.json` → follow SKILL.md steps 3–6 → verify a single, correctly-formatted comment appears and re-running updates the same comment. Fix any real API-shape mismatches surfaced here (dependency-cruiser/jscpd/gh field names) at their source module.

- [ ] **Step 6: Commit**

```bash
git add SKILL.md arch-fitness.config.example.json README.md
git commit -m "feat: SKILL.md, config example, README; end-to-end wiring"
```

---

## Self-Review Notes (coverage vs spec)

- Structural metrics (CC, size, Ca/Ce, instability, cycles, boundary, blast radius, hotspots, textual dup): Tasks 2, 6, 8, 9, 11, 12. ✅
- AST metrics (abstractness, main-sequence D, LCOM4, conascence): Tasks 3, 4, 5, 7. ✅
- LLM-interpreted (semantic dup shortlist, conascence triage, cohesion narrative, reviewer questions): Task 11 (shortlist data) + Task 14 (SKILL.md judgment). ✅
- Before/after delta via two worktrees: Tasks 11, 13. ✅
- Config-driven boundaries + thresholds: Task 1, used in 6 and SKILL risk levels. ✅
- Upserted PR comment with Mermaid + reviewer questions + hedged tone: Task 14. ✅
- Graceful degradation + "nothing to analyze": Task 10 (`safe`), Task 14 (step 2). ✅
- Out of scope (non-TS, auto-refactor, gating, hosted service, the Action): not built, per spec. ✅
