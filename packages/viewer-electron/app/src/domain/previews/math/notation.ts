import temml from 'temml';
import { parseXML, type XMLNode } from '@/domain/previews/data/xml';

const names = new Set(
  (
    'math mrow mi mn mo mtext ms mspace mfrac msqrt mroot mstyle merror mpadded mphantom ' +
    'msub msup msubsup munder mover munderover mmultiscripts mprescripts none mtable mtr mtd menclose mfenced semantics'
  ).split(' '),
);
const flags = new Set([
  'stretchy',
  'largeop',
  'movablelimits',
  'fence',
  'separator',
  'symmetric',
  'accent',
  'accentunder',
  'displaystyle',
  'bevelled',
]);
const lengths = new Set([
  'lspace',
  'rspace',
  'width',
  'height',
  'depth',
  'linethickness',
  'minsize',
  'maxsize',
]);
const choices = new Set(['mathvariant', 'form', 'columnalign', 'rowalign', 'notation']);
const fail = () => new Error('Unsupported mathematical notation.');

/** Use only presentation MathML. No links, styles, HTML, external references or document-defined classes. */
function notation(node: XMLNode, generated: boolean): XMLNode {
  const name = node.name.split(':').at(-1)!;
  if (!names.has(name)) throw fail();
  const attributes: Record<string, string> = Object.create(null);
  for (const [key, value] of Object.entries(node.attributes)) {
    if (key.startsWith('xmlns')) continue;
    if (/^(?:on|href|src|xlink|data-)/i.test(key) || (!generated && key === 'style')) throw fail();
    if (flags.has(key) && /^(true|false)$/.test(value)) attributes[key] = value;
    if (choices.has(key) && /^[a-z -]{1,60}$/.test(value)) attributes[key] = value;
    if (lengths.has(key) && /^-?(?:\d{1,2}(?:\.\d{1,6})?|\.\d{1,6})(?:em|ex|px|pt|%)?$/.test(value))
      attributes[key] = value;
    if ((key === 'rowspan' || key === 'columnspan') && /^[1-9]\d?$/.test(value))
      attributes[key] = value;
    if (
      generated &&
      key === 'class' &&
      /^(?:(?:tml-[a-zA-Z0-9-]+|mathcal|mathscr) *)+$/.test(value)
    )
      attributes[key] = value;
  }
  if (name === 'math') attributes.display = 'block';
  const children: (XMLNode | string)[] = [];
  for (const child of node.children) {
    if (typeof child === 'string') {
      children.push(child);
      continue;
    }
    if (name === 'semantics' && child.name === 'annotation') continue;
    children.push(notation(child, generated));
  }
  return { name, attributes, children };
}
export function mathTree(source: string, format: 'tex' | 'mathml'): XMLNode | undefined {
  const generated = format === 'tex';
  if (!source.trim() || source.length > (generated ? 4096 : 64000)) return;
  try {
    const xml = generated
      ? temml.renderToString(source, {
          displayMode: true,
          trust: false,
          strict: true,
          throwOnError: true,
          xml: true,
          annotate: false,
          maxExpand: 256,
          maxSize: [12, 12],
          macros: Object.create(null),
        })
      : source;
    if (xml.length > 128_000) return;
    const tree = notation(parseXML(new TextEncoder().encode(xml), 3500), generated);
    return tree.name === 'math' ? tree : undefined;
  } catch {
    return;
  }
}
