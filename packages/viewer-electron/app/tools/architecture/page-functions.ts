import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export type PageScopeReason = 'outside' | 'unresolved';

export interface PageScopeProblem {
  file: string;
  line: number;
  name: string;
  reason: PageScopeReason;
}

const app = fileURLToPath(new URL('../..', import.meta.url));

/** The app's own import aliases (`@/`, `@tests/`, `@tools/`), from its tsconfig.json. */
function importAliases(): ts.MapLike<string[]> {
  const { config, error } = ts.readConfigFile(path.join(app, 'tsconfig.json'), (file) =>
    ts.sys.readFile(file),
  );
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  const { paths } = (config as { compilerOptions: { paths: ts.MapLike<string[]> } })
    .compilerOptions;
  return Object.fromEntries(
    Object.entries(paths).map(([alias, targets]) => [
      alias,
      targets.map((target) => path.join(app, target)),
    ]),
  );
}

const options: ts.CompilerOptions = {
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ['lib.esnext.d.ts', 'lib.dom.d.ts'],
  paths: importAliases(),
  noEmit: true,
  skipLibCheck: true,
};

type PageFunction = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction;

/**
 * The function a `pageCall` sends: written inline, or declared in this file or in the one its
 * import leads to, through renames and re-exports. A declaration without a body has no source to
 * check, so it is not an answer.
 */
function pageFunction(argument: ts.Expression, checker: ts.TypeChecker): PageFunction | undefined {
  if (ts.isArrowFunction(argument) || ts.isFunctionExpression(argument)) return argument;
  if (!ts.isIdentifier(argument)) return undefined;
  const named = checker.getSymbolAtLocation(argument);
  const symbol =
    named && named.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(named) : named;
  for (const declaration of symbol?.declarations ?? []) {
    if (ts.isFunctionDeclaration(declaration) && declaration.body) return declaration;
    if (
      ts.isVariableDeclaration(declaration) &&
      declaration.initializer &&
      (ts.isArrowFunction(declaration.initializer) ||
        ts.isFunctionExpression(declaration.initializer))
    )
      return declaration.initializer;
  }
  return undefined;
}

function inType(node: ts.Node, root: ts.Node): boolean {
  for (let parent = node.parent; parent && parent !== root; parent = parent.parent)
    if (
      ts.isTypeNode(parent) ||
      ts.isTypeAliasDeclaration(parent) ||
      ts.isInterfaceDeclaration(parent)
    )
      return true;
  return false;
}

/** Whether `node` names a property, not a binding. */
function propertyName(node: ts.Identifier): boolean {
  const parent = node.parent;
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node)
  );
}

/**
 * Names that page functions use but that are declared in their file outside them. `pageCall`
 * sends only the function's own source to the page, so such a name is undefined there, and type
 * checks cannot tell. Types are erased, so they may come from anywhere. An imported function is
 * checked in its own file and reported there, once however many calls send it. `sources` stands in
 * for files on disk.
 */
export function pageScopeProblems(
  files: string[],
  sources = new Map<string, string>(),
): PageScopeProblem[] {
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = (file) => sources.has(file) || fileExists(file);
  host.readFile = (file) => sources.get(file) ?? readFile(file);
  host.getSourceFile = (file, language, ...rest) => {
    const text = sources.get(file);
    return text === undefined
      ? getSourceFile(file, language, ...rest)
      : ts.createSourceFile(file, text, language);
  };
  const program = ts.createProgram(files, options, host);
  const checker = program.getTypeChecker();
  const problems: PageScopeProblem[] = [];
  const checked = new Set<PageFunction>();
  const report = (node: ts.Node, name: string, reason: PageScopeReason) => {
    const source = node.getSourceFile();
    problems.push({
      file: source.fileName,
      line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
      name,
      reason,
    });
  };
  const inspect = (fn: PageFunction, node: ts.Node) => {
    if (ts.isIdentifier(node) && !propertyName(node) && !inType(node, fn)) {
      const symbol = ts.isShorthandPropertyAssignment(node.parent)
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node);
      const outside = symbol?.declarations?.some(
        (declaration) =>
          declaration.getSourceFile() === fn.getSourceFile() &&
          (declaration.pos < fn.pos || declaration.end > fn.end),
      );
      if (outside) report(node, node.text, 'outside');
    }
    ts.forEachChild(node, (child) => inspect(fn, child));
  };
  for (const file of files) {
    const source = program.getSourceFile(file)!;
    const visit = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'pageCall' &&
        node.arguments[0]
      ) {
        const fn = pageFunction(node.arguments[0], checker);
        if (fn && !checked.has(fn)) {
          checked.add(fn);
          ts.forEachChild(fn, (child) => inspect(fn, child));
        }
        if (!fn) report(node, node.arguments[0].getText(source), 'unresolved');
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return problems;
}
