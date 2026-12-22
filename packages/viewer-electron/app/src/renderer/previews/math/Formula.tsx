import { tr } from '@/domain/language/text';
import { createElement, useMemo, type ReactNode } from 'react';
import { mathTree } from '@/domain/previews/math/notation';
import type { XMLNode } from '@/domain/previews/data/xml';
import { readMath, type Equation } from '@/domain/previews/math/document';
import 'temml/dist/Temml-Local.css';
import './math.css';

function render(node: XMLNode, key = 0): ReactNode {
  const attributes = { ...node.attributes };
  const className = attributes.class;
  delete attributes.class;
  return createElement(
    node.name,
    { ...attributes, key, className },
    node.children.map((child, i) => (typeof child === 'string' ? child : render(child, i))),
  );
}
export function Formula({ source, format }: Pick<Equation, 'source' | 'format'>) {
  const tree = useMemo(() => mathTree(source, format), [source, format]);
  return tree ? (
    <div className="formula">{render(tree)}</div>
  ) : (
    <div className="formula-plain">
      <p className="muted">{tr('Unsupported notation. Showing the saved expression.')}</p>
      <pre>{source}</pre>
    </div>
  );
}
export default function SavedFormula({ source }: { source: string }) {
  const item = useMemo(() => readMath(source, 'tex').items[0], [source]);
  return (
    <div aria-label={tr('Saved equation')} role="group">
      <Formula source={item?.source ?? source} format="tex" />
    </div>
  );
}
