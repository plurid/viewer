import { tr } from '@/domain/language/text';
import JSON5 from 'json5';
import { parse, printParseErrorCode, type ParseError } from 'jsonc-parser';
import { parseAllDocuments } from 'yaml';
import { xmlPlistValue } from './plist';
import { parseXML, type XMLNode } from './xml';
import { knownPreviewProblem } from '@/domain/previews/reader-problem';
import { errorMessage } from '@/domain/errors';
import { plural } from '@/domain/plural';

/** Map data is JSON (GeoJSON, TopoJSON) or XML (GPX tracks, KML places). */
const xmlFormats = ['xml', 'gpx', 'kml'];
export const structuredFormats = [
  'json',
  'jsonc',
  'json5',
  'geojson',
  'topojson',
  'yaml',
  'yml',
  'plist',
  ...xmlFormats,
] as const;
export const isStructured = (extension: string) =>
  (structuredFormats as readonly string[]).includes(extension);
export interface DataNode {
  path: string;
  parent?: string;
  name: string;
  depth: number;
  kind: 'object' | 'array' | 'value' | 'reference';
  summary: string;
  value: unknown;
  children: string[];
}
export interface StructuredData {
  format?: 'xml';
  nodes: DataNode[];
  roots: string[];
  error?: string;
  diagnostic?: string;
  limited: boolean;
}
const pointer = (key: string) => key.replace(/~/g, '~0').replace(/\//g, '~1');
const scalar = (value: unknown) =>
  typeof value === 'string' ? JSON.stringify(value) : String(value);

/** Parse a bounded inspection tree; source text is retained separately, never rewritten.
 * YAML uses its core schema, string keys and a bounded alias expansion budget. */
export function inspectStructured(
  text: string,
  extension: string,
  maximum = 50_000,
): StructuredData {
  const result: StructuredData = { nodes: [], roots: [], limited: false };
  try {
    if (text.length > 1_000_000) throw new Error('Files over 1 MB show as text only.');
    if (xmlFormats.includes(extension)) return inspectXMLTree(text, maximum);
    let values: unknown[];
    if (extension === 'yaml' || extension === 'yml') {
      const documents = parseAllDocuments(text, {
        stringKeys: true,
        customTags: [],
        logLevel: 'error',
      });
      if (documents.length > 100)
        throw new Error('Files with over 100 YAML documents show as text only.');
      values = documents.map((document) => {
        if (document.errors[0]) throw document.errors[0];
        return document.toJS({ maxAliasCount: 100 });
      });
    } else if (extension === 'json5') values = [JSON5.parse(text) as unknown];
    else if (extension === 'plist') values = [xmlPlistValue(text)];
    else if (extension === 'jsonc') {
      const errors: ParseError[] = [];
      const value: unknown = parse(text, errors, { allowTrailingComma: true });
      if (errors[0]) {
        const before = text.slice(0, errors[0].offset).split('\n');
        throw new Error(
          tr('{problem} at line {line}, column {column}', {
            problem: printParseErrorCode(errors[0].error),
            line: before.length,
            column: before.at(-1)!.length + 1,
          }),
        );
      }
      values = [value];
    } else values = [JSON.parse(text) as unknown];
    const seen = new WeakMap<object, string>();
    const pending = values
      .map((value, index) => ({
        value,
        path: values.length === 1 ? '' : '/' + index,
        name: values.length === 1 ? 'root' : tr('Document {count}', { count: index + 1 }),
        depth: 0,
        parent: undefined as string | undefined,
      }))
      .reverse();
    while (pending.length && result.nodes.length < maximum) {
      const item = pending.pop()!;
      const object = item.value !== null && typeof item.value === 'object';
      const previous = object ? seen.get(item.value as object) : undefined;
      const node: DataNode = {
        ...item,
        kind:
          previous !== undefined
            ? 'reference'
            : object
              ? Array.isArray(item.value)
                ? 'array'
                : 'object'
              : 'value',
        children: [],
        summary: '',
      };
      if (item.parent === undefined) result.roots.push(item.path);
      if (previous !== undefined) node.summary = `↪ ${previous || '/'}`;
      else if (object) {
        seen.set(item.value as object, item.path);
        const entries = Object.entries(item.value as Record<string, unknown>);
        node.summary = Array.isArray(item.value)
          ? plural(entries.length, 'item')
          : plural(entries.length, 'key');
        if (item.depth >= 64) {
          node.summary += tr(' · depth limit');
          result.limited = true;
        } else {
          const bounded = entries.slice(
            0,
            Math.max(0, maximum - result.nodes.length - pending.length - 1),
          );
          if (bounded.length < entries.length) result.limited = true;
          for (let index = bounded.length - 1; index >= 0; index--) {
            const [name, value] = bounded[index]!;
            const path = item.path + '/' + pointer(name);
            pending.push({ value, path, parent: item.path, name, depth: item.depth + 1 });
          }
          node.children = bounded.map(([key]) => item.path + '/' + pointer(key));
        }
      } else node.summary = scalar(item.value).slice(0, 500);
      result.nodes.push(node);
    }
    if (pending.length) result.limited = true;
  } catch (error) {
    const message = errorMessage(error);
    const reason = knownPreviewProblem(error);
    if (reason) {
      result.error = reason;
      if (reason !== message) result.diagnostic = message;
    } else {
      const location =
        /\bline (\d+),? column (\d+)\b/i.exec(message) ?? /\bat (\d+):(\d+)\b/.exec(message);
      const at = location
        ? tr(' at line {value}, column {value2}', { value: location[1], value2: location[2] })
        : '';
      result.error = tr('Invalid {toUpperCase}{at}. Source is shown below.', {
        toUpperCase: extension.toUpperCase(),
        at,
      });
      result.diagnostic = message;
    }
  }
  return result;
}

function inspectXMLTree(text: string, maximum: number): StructuredData {
  let root: XMLNode;
  try {
    root = parseXML(new TextEncoder().encode(text), maximum);
  } catch (error) {
    // a file too large for the reader is not a broken file: it reads as text
    if (error instanceof Error && error.message.endsWith('than Viewer reads.'))
      throw new Error('XML this large shows as text only.', { cause: error });
    throw error;
  }
  const result: StructuredData = { format: 'xml', nodes: [], roots: [], limited: false };
  const add = (
    value: XMLNode | string,
    name: string,
    path: string,
    depth: number,
    parent?: string,
  ): void => {
    if (result.nodes.length >= maximum) {
      result.limited = true;
      return;
    }
    const element = typeof value !== 'string';
    const node: DataNode = {
      value,
      name,
      path,
      parent,
      depth,
      kind: element ? 'object' : 'value',
      summary: element
        ? `${plural(Object.keys(value.attributes).length, 'attribute')} · ${plural(value.children.length, 'child', 'children')}`
        : JSON.stringify(value).slice(0, 500),
      children: [],
    };
    result.nodes.push(node);
    if (!parent) result.roots.push(path);
    if (!element) return;
    for (const [name, attribute] of Object.entries(value.attributes)) {
      const child = path + '/@' + name;
      node.children.push(child);
      add(attribute, '@' + name, child, depth + 1, path);
    }
    const counts = new Map<string, number>();
    for (const item of value.children) {
      if (typeof item === 'string' && !item.trim()) continue;
      const name = typeof item === 'string' ? 'text()' : item.name;
      const index = (counts.get(name) ?? 0) + 1;
      counts.set(name, index);
      const child = `${path}/${name}[${index}]`;
      node.children.push(child);
      add(item, name, child, depth + 1, path);
    }
  };
  add(root, root.name, '/' + root.name + '[1]', 0);
  return result;
}

/** Serialize one selected XML subtree on demand, avoiding a copy per ancestor. */
export function copyXMLValue(value: unknown): string {
  if (typeof value === 'string') return value;
  const node = value as XMLNode;
  const escape = (text: string) =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const serialize = (node: XMLNode): string =>
    '<' +
    node.name +
    Object.entries(node.attributes)
      .map(([key, value]) => ` ${key}="${escape(value)}"`)
      .join('') +
    '>' +
    node.children
      .map((item) => (typeof item === 'string' ? escape(item) : serialize(item)))
      .join('') +
    '</' +
    node.name +
    '>';
  return serialize(node);
}

export interface TreeExpansion {
  all: boolean;
  open: string[];
  closed: string[];
}
export function visibleDataRows(
  data: StructuredData,
  expansion: TreeExpansion,
  search = '',
): DataNode[] {
  const term = search.trim().toLocaleLowerCase();
  const included = new Set<string>();
  const byPath = new Map(data.nodes.map((node) => [node.path, node]));
  if (term)
    for (const node of data.nodes)
      if ((node.name + ' ' + node.summary + ' ' + node.path).toLocaleLowerCase().includes(term)) {
        let ancestor: DataNode | undefined = node;
        while (ancestor && !included.has(ancestor.path)) {
          included.add(ancestor.path);
          ancestor = ancestor.parent === undefined ? undefined : byPath.get(ancestor.parent);
        }
      }
  const rows: DataNode[] = [];
  const open = new Set(expansion.open),
    closed = new Set(expansion.closed);
  const reachable = new Set(data.roots);
  for (const node of data.nodes) {
    if (term ? !included.has(node.path) : !reachable.has(node.path)) continue;
    rows.push(node);
    if (term || (expansion.all ? !closed.has(node.path) : open.has(node.path)))
      for (const child of node.children) reachable.add(child);
  }
  return rows;
}

export function copyDataValue(value: unknown): string {
  if (typeof value === 'string') return value;
  const seen = new WeakSet<object>();
  let count = 0;
  return (
    JSON.stringify(
      value,
      (_key, value: unknown) => {
        if (++count > 50_000)
          throw new Error('This value is too large to copy. Copy it from Source instead.');
        if (value && typeof value === 'object') {
          if (seen.has(value)) return '[Reference]';
          seen.add(value);
        }
        return typeof value === 'bigint' ? value.toString() : value;
      },
      2,
    ) ?? String(value)
  );
}
