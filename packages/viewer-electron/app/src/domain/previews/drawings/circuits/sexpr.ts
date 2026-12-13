import { complex, invalid } from './plot';

export type Form = (string | Form)[];
export const atom = (f: Form | undefined, at = 1) => (typeof f?.[at] === 'string' ? f[at] : '');
export const tag = (f: Form) => atom(f, 0);
export const child = (f: Form | undefined, name: string) =>
  f?.find((value): value is Form => Array.isArray(value) && tag(value) === name);
export const children = (f: Form, name?: string) =>
  f.filter((value): value is Form => Array.isArray(value) && (!name || tag(value) === name));

/** Read KiCad lists without evaluating expressions or following library links. */
export function parseForm(source: string) {
  const root: Form = [];
  const parents: Form[] = [root];
  const token = /\s+|;[^\r\n]*|\(|\)|"(?:[^"\\]|\\[\s\S])*"|[^\s();"\u0000]+/guy;
  let count = 0;
  let offset = 0;
  while (offset < source.length) {
    const found = token.exec(source);
    if (!found) throw invalid();
    offset = token.lastIndex;
    const value = found[0];
    if (/^[\s;]/u.test(value)) continue;
    if (++count > 2_500_000 || parents.length > 80 || value.length > 1_000_000) throw complex();
    const current = parents.at(-1)!;
    if (value === '(') {
      const item: Form = [];
      current.push(item);
      parents.push(item);
    } else if (value === ')') {
      if (parents.length < 2 || !tag(current)) throw invalid();
      parents.pop();
    } else if (value.startsWith('"')) {
      current.push(
        value
          .slice(1, -1)
          .replace(/\\(["\\nrt])/gu, (_, code: string) =>
            code === 'n' ? '\n' : code === 'r' ? '\r' : code === 't' ? '\t' : code,
          ),
      );
    } else current.push(value);
  }
  if (parents.length !== 1 || root.length !== 1 || !Array.isArray(root[0])) throw invalid();
  return root[0];
}
