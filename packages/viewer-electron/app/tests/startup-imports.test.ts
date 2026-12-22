import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

/**
 * The window's first screen loads only what it shows: a reader, an editor or a terminal loads with
 * its first plane. One import in the wrong module brought all of PDF.js, 470 KB, into every start.
 */
const heavy = ['pdfjs-dist', 'three', '@codemirror/', '@xterm/', 'katex', 'h5wasm', 'web-ifc'];
const root = path.resolve('src');

function resolved(from: string, specifier: string): string | undefined {
  const base = specifier.startsWith('@/')
    ? path.join(root, specifier.slice(2))
    : specifier.startsWith('.')
      ? path.resolve(path.dirname(from), specifier)
      : undefined;
  if (!base) return undefined;
  return ['', '.ts', '.tsx', '/index.ts', '/index.tsx']
    .map((ending) => base + ending)
    .find((file) => statSync(file, { throwIfNoEntry: false })?.isFile());
}

/** The modules a file needs before it runs; `import()` and types are left out. */
function needs(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
  return source.statements.flatMap((statement) => {
    if (ts.isImportDeclaration(statement)) {
      if (statement.importClause?.isTypeOnly) return [];
      const named = statement.importClause?.namedBindings;
      const onlyTypes =
        !statement.importClause?.name &&
        named &&
        ts.isNamedImports(named) &&
        named.elements.length > 0 &&
        named.elements.every((item) => item.isTypeOnly);
      return onlyTypes ? [] : [(statement.moduleSpecifier as ts.StringLiteral).text];
    }
    if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && !statement.isTypeOnly)
      return [(statement.moduleSpecifier as ts.StringLiteral).text];
    return [];
  });
}

it('loads no reader, editor or terminal library with the first screen', () => {
  const from = new Map<string, string | undefined>(
    ['renderer.tsx', 'renderer/start.tsx', 'renderer/App.tsx'].map((file) => [
      path.join(root, file),
      undefined,
    ]),
  );
  const found: string[] = [];
  for (const file of from.keys())
    for (const specifier of needs(file)) {
      const target = resolved(file, specifier);
      if (target && /\.tsx?$/.test(target)) {
        if (!from.has(target)) from.set(target, file);
      } else if (heavy.some((name) => specifier === name || specifier.startsWith(name))) {
        const chain = [specifier];
        for (let at: string | undefined = file; at; at = from.get(at))
          chain.push(path.relative(root, at));
        found.push(chain.join(' < '));
      }
    }
  expect(from.size).toBeGreaterThan(300);
  expect(found).toEqual([]);
});
