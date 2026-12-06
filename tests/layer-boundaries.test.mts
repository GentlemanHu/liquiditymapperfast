import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = process.cwd();
const SRC = path.join(ROOT, 'src');

/** Relative import/export specifiers parsed from `filePath` using the TypeScript AST (comments and strings ignored). */
function specifiersOf(filePath: string): string[] {
  const text = fs.readFileSync(filePath, 'utf8');
  const sf = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, false);
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      out.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0]!)) {
      out.push(node.arguments[0]!.text);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      out.push(node.argument.literal.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

function listTs(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listTs(full));
    else if (/\.(?:ts|mts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(full);
  }
  return out.sort();
}

const relFromSrc = (p: string): string => path.relative(SRC, p).replace(/\\/g, '/');
const resolveRel = (fromFile: string, spec: string): string => path.relative(SRC, path.resolve(path.dirname(fromFile), spec)).replace(/\\/g, '/');

test('src/shared/ has zero external imports and zero relative imports outside src/shared/', () => {
  const sharedDir = path.join(SRC, 'shared');
  const violations: string[] = [];
  for (const file of listTs(sharedDir)) {
    const rel = relFromSrc(file);
    for (const spec of specifiersOf(file)) {
      if (!spec.startsWith('.')) {
        violations.push(`${rel} -> external "${spec}"`);
        continue;
      }
      const target = resolveRel(file, spec);
      if (!target.startsWith('shared/')) violations.push(`${rel} -> outside "${spec}" (${target})`);
    }
  }
  assert.deepEqual(violations, []);
});

test('src/shared/ touches no unguarded browser DOM globals', () => {
  const forbidden = new Set(['window', 'document', 'localStorage', 'sessionStorage', 'indexedDB', 'HTMLElement', 'HTMLCanvasElement', 'ResizeObserver']);
  const violations: string[] = [];
  for (const file of listTs(path.join(SRC, 'shared'))) {
    const rel = relFromSrc(file);
    const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node): void => {
      if (ts.isIdentifier(node) && forbidden.has(node.text)) {
        const parent = node.parent;
        const isPropertyName =
          (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
          (ts.isPropertyAssignment(parent) && parent.name === node) ||
          (ts.isPropertySignature(parent) && parent.name === node) ||
          (ts.isMethodDeclaration(parent) && parent.name === node) ||
          (ts.isParameter(parent) && parent.name === node) ||
          (ts.isVariableDeclaration(parent) && parent.name === node) ||
          (ts.isBindingElement(parent) && parent.name === node) ||
          (ts.isShorthandPropertyAssignment(parent) && parent.name === node);
        if (!isPropertyName && node.text !== 'window') {
          violations.push(`${rel}: ${node.text}`);
        }
        if (node.text === 'window' && ts.isPropertyAccessExpression(parent) && parent.expression === node) {
          const prop = parent.name.text;
          if (['location', 'document', 'localStorage', 'addEventListener', 'setInterval', 'setTimeout', 'innerWidth', 'devicePixelRatio'].includes(prop)) {
            violations.push(`${rel}: window.${prop}`);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  assert.deepEqual(violations, []);
});

test('standalone src/app/heatmap/ core imports only within src/app/heatmap/ (no i18n, theme, store, or view)', () => {
  const coreFiles = ['gl.ts', 'canvas.ts', 'ramp.ts', 'window.ts', 'coins.ts', 'index.ts'];
  const violations: string[] = [];
  for (const name of coreFiles) {
    const file = path.join(SRC, 'app', 'heatmap', name);
    for (const spec of specifiersOf(file)) {
      if (!spec.startsWith('.')) { violations.push(`app/heatmap/${name} -> external "${spec}"`); continue; }
      const target = resolveRel(file, spec);
      if (!target.startsWith('app/heatmap/')) violations.push(`app/heatmap/${name} -> outside "${spec}" (${target})`);
      if (target === 'app/heatmap/lut.ts') violations.push(`app/heatmap/${name} -> ui lut.ts`);
    }
  }
  assert.deepEqual(violations, []);
});

test('src/app/script/lang/ execution modules stay free of i18n, store, panes, and external imports', () => {
  const langDir = path.join(SRC, 'app', 'script', 'lang');
  const violations: string[] = [];
  for (const file of listTs(langDir)) {
    const rel = relFromSrc(file);
    if (rel === 'app/script/lang/reference.ts') continue; // doc formatter reads inEnglish + messages
    for (const spec of specifiersOf(file)) {
      if (!spec.startsWith('.')) { violations.push(`${rel} -> external "${spec}"`); continue; }
      const target = resolveRel(file, spec);
      if (!target.startsWith('app/script/')) violations.push(`${rel} -> outside script/ "${spec}" (${target})`);
      if (target === 'app/script/messages.ts') violations.push(`${rel} -> messages.ts (i18n)`);
    }
  }
  assert.deepEqual(violations, []);
});

test('src/app/source.ts and decoupled models do not import store.ts or panes/ (and arithmetic models stay free of i18n.ts)', () => {
  const noStoreOrPanes = [
    'app/source.ts',
    'app/cvd/families.ts',
    'app/script/inputs.ts',
    'app/tpo/model.ts',
    'app/vwap/vwap.ts',
    'app/keylevels/levels.ts',
    'app/keylevels/history.ts',
    'app/footprint/runs.ts',
    'app/traded/levels.ts',
    'app/measures/model.ts',
    'app/measures/defs/oi.ts',
    'app/measures/volume-strip.ts',
    'app/range/delta-lines.ts',
    'app/range/oi-lines.ts',
    'app/range/oi-summary.ts',
    'app/range/stats.ts',
  ];
  const noI18n = new Set([
    'app/source.ts',
    'app/cvd/families.ts',
    'app/script/inputs.ts',
    'app/tpo/model.ts',
    'app/vwap/vwap.ts',
    'app/keylevels/levels.ts',
    'app/keylevels/history.ts',
    'app/footprint/runs.ts',
    'app/traded/levels.ts',
    'app/range/oi-summary.ts',
  ]);
  const violations: string[] = [];
  for (const rel of noStoreOrPanes) {
    const file = path.join(SRC, rel);
    for (const spec of specifiersOf(file)) {
      if (!spec.startsWith('.')) continue;
      const target = resolveRel(file, spec);
      if (target === 'app/store.ts' || target.startsWith('app/panes/') || (noI18n.has(rel) && target === 'app/i18n.ts')) {
        violations.push(`${rel} -> ${target}`);
      }
    }
  }
  assert.deepEqual(violations, []);
});

test('library barrel entry points never transitively pull in store.ts, i18n.ts, theme.ts, plus/, or panes/', () => {
  const roots = ['shared/index.ts', 'app/heatmap/index.ts', 'app/script/lang/index.ts'];
  const forbidden = (rel: string): boolean =>
    rel === 'app/store.ts' || rel === 'app/i18n.ts' || rel === 'app/theme.ts' || rel.startsWith('app/plus/') || rel.startsWith('app/panes/');
  const violations: string[] = [];
  for (const root of roots) {
    const seen = new Set<string>([root]);
    const stack = [root];
    while (stack.length) {
      const cur = stack.pop()!;
      const full = path.join(SRC, cur);
      for (const spec of specifiersOf(full)) {
        if (!spec.startsWith('.')) { violations.push(`${root} -> ${cur} -> external "${spec}"`); continue; }
        const next = resolveRel(full, spec);
        if (forbidden(next)) { violations.push(`${root} -> ${cur} -> ${next}`); continue; }
        if (!seen.has(next) && fs.existsSync(path.join(SRC, next))) { seen.add(next); stack.push(next); }
      }
    }
  }
  assert.deepEqual(violations, []);
});
