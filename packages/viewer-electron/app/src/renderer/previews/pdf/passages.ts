import type { Passage } from '../../../domain/files/relationships';

export function selectedPassage(layer: HTMLElement, page: number): Passage | undefined {
  const selection = layer.ownerDocument.getSelection();
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!layer.contains(range.commonAncestorContainer)) return;
  const quote = range.toString();
  if (!quote.trim()) return;
  const before = range.cloneRange();
  before.selectNodeContents(layer);
  before.setEnd(range.startContainer, range.startOffset);
  return { page, offset: before.toString().length, quote };
}

/** PDF.js rebuilds its spans on every zoom. Recreate a range only if the quoted text still agrees. */
export function passageRange(layer: HTMLElement, passage: Passage) {
  const { offset, quote } = passage;
  const end = offset + quote.length;
  const nodes = layer.ownerDocument.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  const range = layer.ownerDocument.createRange();
  let at = 0;
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    const next = at + (node.nodeValue?.length ?? 0);
    if (at <= offset && offset < next) range.setStart(node, offset - at);
    if (next >= end) {
      range.setEnd(node, end - at);
      return range.toString() === quote ? range : undefined;
    }
    at = next;
  }
}
