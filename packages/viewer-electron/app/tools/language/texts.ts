/**
 * The interface's English, read from the source: every text given to `tr`, `trNodes` and the
 * counting functions, and the command and setting tables whose labels are translated where they
 * are shown.
 */
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

export interface InterfaceTexts {
  texts: Set<string>;
  /** By the English for one, as the catalog's `counted`. */
  counted: Set<string>;
  /** Every string of the code, with a template's values named: a finished message is one of these,
   * and `trMessage` translates it where it is shown. */
  written: Set<string>;
  /** The written texts that are sentences, and the file of each. */
  sentences: Map<string, string>;
}

const commandFields = new Set(['label', 'detail', 'unavailable', 'group']);
const settingFields = new Set(['label', 'detail', 'category', 'section', 'custom']);

/** The strings an expression can be: both sides of a condition or a fallback. */
function strings(node: ts.Node | undefined): string[] {
  if (!node) return [];
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (ts.isParenthesizedExpression(node)) return strings(node.expression);
  if (ts.isConditionalExpression(node))
    return [...strings(node.whenTrue), ...strings(node.whenFalse)];
  if (ts.isBinaryExpression(node)) return [...strings(node.left), ...strings(node.right)];
  return [];
}

/** A piece of a composed text: its words, or the source of a value in it. */
type Piece = string | { value: string };
const hasText = (pieces: readonly Piece[]) => pieces.some((piece) => typeof piece === 'string');
/** Past these many readings a condition counts as a value. */
const maximumReadings = 32;

/** Every reading of an expression that makes a text: one for each side of a condition in it. */
function readings(node: ts.Expression, source: ts.SourceFile): Piece[][] {
  const after = (starts: Piece[][], ends: Piece[][], end: ts.Expression): Piece[][] =>
    starts.length * ends.length > maximumReadings
      ? starts.map((start) => [...start, { value: end.getText(source) }])
      : starts.flatMap((start) => ends.map((pieces) => [...start, ...pieces]));
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [[node.text]];
  if (ts.isParenthesizedExpression(node)) return readings(node.expression, source);
  if (ts.isConditionalExpression(node)) {
    const sides = [...readings(node.whenTrue, source), ...readings(node.whenFalse, source)];
    // two values are one value: only words make another reading
    if (sides.some(hasText)) return sides;
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken &&
    hasText(readings(node.right, source)[0]!)
  )
    return [[{ value: node.left.getText(source) }], ...readings(node.right, source)];
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = readings(node.left, source);
    const right = readings(node.right, source);
    // `index + 1` is a sum
    if ([...left, ...right].some(hasText)) return after(left, right, node.right);
  }
  if (ts.isTemplateExpression(node))
    return node.templateSpans.reduce(
      (found, span) =>
        after(found, readings(span.expression, source), span.expression).map((pieces) => [
          ...pieces,
          span.literal.text,
        ]),
      [[node.head.text]] as Piece[][],
    );
  return [[{ value: node.getText(source) }]];
}

/** A composed text as the catalog names it: `Reading ${file.name}` is `Reading {name}`. */
function namedText(pieces: readonly Piece[]): string {
  const values = new Map<string, string>();
  const nameOf = (expression: string): string => {
    const last = /(\w+)(\([^()]*\))?$/.exec(expression)?.[1] ?? 'value';
    const name = /^\d/.test(last) || last === 'length' ? 'count' : last;
    let free = name;
    for (let next = 2; values.has(free) && values.get(free) !== expression; next++)
      free = name + next;
    values.set(free, expression);
    return free;
  };
  return pieces
    .map((piece) => (typeof piece === 'string' ? piece : `{${nameOf(piece.value)}}`))
    .join('');
}

/** A text without its values' names, which a catalog may choose itself. */
export const textShape = (text: string): string => text.replace(/\{\w+\}/g, '{}');

/** Tables of the sentences a preview card or a model error may say: none is given to `tr` there. */
const sentenceTables = ['previews/reader-problem.ts', 'models/provider-errors.ts'];
const isSentence = (text: string) => /^[A-Z].* .*\.$/.test(text) && !/ line 12\.$/.test(text);

function readCall(node: ts.CallExpression, source: ts.SourceFile, found: InterfaceTexts): void {
  const name = node.expression.getText(source);
  const [first, second] = node.arguments;
  if (name === 'tr' || name === 'trNodes') {
    for (const text of strings(first)) found.texts.add(text);
  } else if (name === 'countedText' || name === 'pluralWord') {
    for (const text of strings(second)) found.counted.add(text);
  } else if (name === 'plural' || name === 'countText') {
    for (const text of strings(second)) found.counted.add(`{count} ${text}`);
    // a noun translated before it is counted has no plural: this text is never in a catalog
    if (second && ts.isCallExpression(second)) found.counted.add(node.getText(source));
  }
}

function readTable(node: ts.PropertyAssignment, file: string, found: InterfaceTexts): void {
  const name = node.name.getText();
  const settings = file.endsWith('preferences/catalog.ts');
  const fields = settings
    ? settingFields
    : /\/commands(\/|\.ts$)/.test(file)
      ? commandFields
      : undefined;
  if (fields?.has(name)) for (const text of strings(node.initializer)) found.texts.add(text);
  if (!settings || name !== 'choices' || !ts.isArrayLiteralExpression(node.initializer)) return;
  for (const choice of node.initializer.elements)
    if (ts.isArrayLiteralExpression(choice))
      for (const text of strings(choice.elements[1])) found.texts.add(text);
}

/** Whether a text has a word to translate, and is not only a sign, a number or a value. */
const hasWords = (text: string) => /[A-Za-z]{2}/.test(text.replace(/\{\w+\}/g, ''));

export function interfaceTexts(appRoot: string): InterfaceTexts {
  const found: InterfaceTexts = {
    texts: new Set(),
    counted: new Set(),
    written: new Set(),
    sentences: new Map(),
  };
  for (const file of globSync('src/**/*.{ts,tsx}', { cwd: appRoot })) {
    if (file.includes('domain/language/')) continue;
    const source = ts.createSourceFile(
      file,
      readFileSync(path.join(appRoot, file), 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) readCall(node, source, found);
      if (ts.isPropertyAssignment(node)) readTable(node, file, found);
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        found.written.add(node.text);
        if (isSentence(node.text)) found.sentences.set(node.text, file);
        if (sentenceTables.some((table) => file.endsWith(table)) && isSentence(node.text))
          found.texts.add(node.text);
      }
      const composed =
        ts.isTemplateExpression(node) ||
        (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken);
      if (composed)
        for (const pieces of readings(node, source)) {
          const text = namedText(pieces);
          found.written.add(text);
          if (isSentence(text)) found.sentences.set(text, file);
        }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return { ...found, texts: new Set([...found.texts].filter(hasWords)) };
}
