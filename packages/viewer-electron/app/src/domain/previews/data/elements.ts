import type { XMLNode } from './xml';
export const tag = (node: XMLNode) => node.name.split(':').at(-1)!;
export function elements(node: XMLNode | undefined, name?: string) {
  return (node?.children ?? []).filter(
    (x): x is XMLNode => typeof x !== 'string' && (!name || tag(x) === name),
  );
}
export const content = (node?: XMLNode) =>
  node?.children
    .filter((x) => typeof x === 'string')
    .join('')
    .trim() ?? '';
export const field = (node: XMLNode | undefined, name: string) => content(elements(node, name)[0]);
