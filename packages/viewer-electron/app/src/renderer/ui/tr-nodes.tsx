import { Fragment, type ReactNode } from 'react';
import { tr } from '@/domain/language/text';

/**
 * A sentence with keys, links or bold words in it, translated whole so that each language orders
 * them itself: `trNodes('Press {key} to quit', { key: <kbd>⌘Q</kbd> })`.
 */
export function trNodes(source: string, nodes: Readonly<Record<string, ReactNode>>): ReactNode {
  return tr(source)
    .split(/(\{\w+\})/)
    .map((part, index) => {
      const name = /^\{(\w+)\}$/.exec(part)?.[1];
      return (
        <Fragment key={index}>{name && Object.hasOwn(nodes, name) ? nodes[name] : part}</Fragment>
      );
    });
}
