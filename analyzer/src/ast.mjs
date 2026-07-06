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
      // edge if method i calls method j (this.j()); relies on TS not allowing field and method to share a name
      for (let i = 0; i < methods.length; i++) {
        for (const f of fieldsUsed[i]) if (index.has(f)) union(i, index.get(f));
      }
      const roots = new Set(names.map((_, i) => find(i)));
      out.push({ class: cls.getName() ?? 'Anonymous', file, lcom4: roots.size });
    }
  }
  return out;
}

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
