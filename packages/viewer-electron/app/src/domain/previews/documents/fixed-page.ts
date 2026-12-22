import { parseXML, type XMLNode } from '@/domain/previews/data/xml';
import { embeddedMember, xpsPart } from './embedded';

interface Shape {
  data: string;
  rule: 'evenodd' | 'nonzero';
}
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
interface Gradient {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stops: { offset: number; color: string }[];
}
interface Drawing {
  transform?: string;
  opacity?: number;
  clip?: Shape;
}
export type PageMark = Drawing &
  (
    | { kind: 'group'; children: PageMark[] }
    | {
        kind: 'text';
        x: number;
        y: number;
        text: string;
        size: number;
        fill: string;
        bold: boolean;
        italic: boolean;
        rtl: boolean;
        sideways: boolean;
      }
    | { kind: 'path'; shape: Shape; fill: string | Gradient; stroke: string; thickness: number }
    | { kind: 'picture'; shape: Shape; part: string; viewport: Box; viewbox?: Box }
  );
export interface FixedPage {
  width: number;
  height: number;
  marks: PageMark[];
  pictures: Set<string>;
  partial: boolean;
}

const tag = (node: XMLNode) => node.name.split(':').at(-1);
const children = (node: XMLNode) => node.children.filter((child) => typeof child !== 'string');
const property = (node: XMLNode, name: string) =>
  children(node).find((child) => tag(child) === tag(node) + '.' + name);
function number(value?: string) {
  if (!value || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) return;
  const result = Number(value);
  return Math.abs(result) <= 1000000 ? result : undefined;
}

function numbers(value: string, count: number) {
  const values = value
    .trim()
    .split(/[\s,]+/, count + 1)
    .map(number);
  return values.length === count && values.every((v) => v !== undefined) ? values : undefined;
}

function rectangle(value?: string): Box | undefined {
  const values = value ? numbers(value, 4) : undefined;
  if (!values || values[2]! <= 0 || values[3]! <= 0) return;
  return { x: values[0]!, y: values[1]!, width: values[2]!, height: values[3]! };
}

/** XPS puts alpha first. Only literal RGB and ARGB are translated to paint. */
function color(value?: string) {
  if (!value || !/^#[a-f\d]{3,4}(?:[a-f\d]{3,4})?$/i.test(value)) return;
  if (value.length === 4 || value.length === 7) return value;
  const alpha = value.length === 5 ? 1 : value.length === 9 ? 2 : 0;
  if (alpha) return '#' + value.slice(1 + alpha) + value.slice(1, 1 + alpha);
}

function shape(value?: string): Shape | undefined {
  if (!value) return;
  const data = value.trim().replace(/^F[01]\s*/, '');
  if (!/^[Mm][\s,\d.+\-eEmlhvcsqtaz]*$/i.test(data)) return;
  return { data, rule: value.trimStart().startsWith('F1') ? 'nonzero' : 'evenodd' };
}

type Brushes = (node: XMLNode, property: string) => XMLNode | undefined;
function brushes(node: XMLNode, parent?: Brushes): Brushes {
  const prop = property(node, 'Resources');
  const dictionary = prop && children(prop).find((child) => tag(child) === 'ResourceDictionary');
  const local = new Map<string, XMLNode>();
  if (dictionary) {
    for (const entry of children(dictionary)) {
      const key = entry.attributes['x:Key'];
      if (key && key.length <= 256 && tag(entry)?.endsWith('Brush')) local.set(key, entry);
    }
  }
  return (child, name) => {
    const key = /^\{StaticResource\s+([^\s{}]{1,256})\}$/.exec(child.attributes[name] ?? '')?.[1];
    if (key) return local.get(key) ?? parent?.(child, name);
    const value = property(child, name);
    return value && children(value)[0];
  };
}

function solid(brush: Brushes, node: XMLNode, name: string, fallback: string) {
  const paint = brush(node, name);
  if (paint) return tag(paint) === 'SolidColorBrush' ? color(paint.attributes.Color) : undefined;
  return node.attributes[name] ? color(node.attributes[name]) : fallback;
}

function gradient(paint: XMLNode): Gradient | undefined {
  const a = paint.attributes;
  const start = numbers(a.StartPoint ?? '', 2);
  const end = numbers(a.EndPoint ?? '', 2);
  const items = property(paint, 'GradientStops') ?? paint;
  if (!start || !end || items.children.length > 130 || a.Transform) return;
  const stops: Gradient['stops'] = [];
  for (const item of children(items)) {
    const ink = color(item.attributes.Color);
    const offset = number(item.attributes.Offset);
    if (!ink || offset === undefined || offset < 0 || offset > 1 || stops.length >= 64) return;
    stops.push({ offset, color: ink });
  }
  if (stops.length < 2) return;
  return { x1: start[0]!, y1: start[1]!, x2: end[0]!, y2: end[1]!, stops };
}

/** Convert the supported drawing primitives to data. Never forward arbitrary markup,
 * styles, fonts, links or resource dictionaries to the browser. */
export function fixedPage(part: string, xml: string): FixedPage {
  const root = parseXML(new TextEncoder().encode(xml), 16000);
  const width = number(root.attributes.Width);
  const height = number(root.attributes.Height);
  if (
    tag(root) !== 'FixedPage' ||
    !width ||
    !height ||
    Math.min(width, height) <= 0 ||
    Math.max(width, height) > 40000
  )
    throw new Error('Invalid fixed page dimensions.');
  const result: FixedPage = { width, height, marks: [], pictures: new Set(), partial: false };
  function omit(): undefined {
    result.partial = true;
    return undefined;
  }
  let gradients = 0;
  function mark(node: XMLNode, depth: number, brush: Brushes): PageMark | undefined {
    if (depth > 32) return omit();
    const a = node.attributes;
    const common: Drawing = {};
    if (a.Opacity !== undefined) {
      const opacity = number(a.Opacity);
      if (opacity === undefined || opacity > 1 || opacity < 0) return omit();
      if (!opacity) return;
      common.opacity = opacity;
    }
    const transform = a.RenderTransform ?? brush(node, 'RenderTransform')?.attributes.Matrix;
    if (transform) {
      const matrix = numbers(transform, 6);
      if (!matrix) return omit();
      common.transform = 'matrix(' + matrix.join(' ') + ')';
    }
    if (a.Clip) {
      common.clip = shape(a.Clip);
      if (!common.clip) return omit();
    }
    if (a.OpacityMask || property(node, 'OpacityMask') || property(node, 'Clip')) return omit();
    switch (tag(node)) {
      case 'Canvas': {
        const local = brushes(node, brush);
        const items = children(node)
          .filter((child) => !tag(child)?.startsWith('Canvas.'))
          .map((child) => mark(child, depth + 1, local))
          .filter((item) => item !== undefined);
        if (items.length) return { ...common, kind: 'group', children: items };
        return;
      }
      case 'Glyphs': {
        const x = number(a.OriginX);
        const y = number(a.OriginY);
        const size = number(a.FontRenderingEmSize);
        const text = a.UnicodeString?.replace(/^\{\}/, '');
        const fill = solid(brush, node, 'Fill', '#000');
        if (
          x === undefined ||
          y === undefined ||
          !size ||
          size < 0 ||
          size > 4096 ||
          !text ||
          !fill
        )
          return omit();
        return {
          ...common,
          kind: 'text',
          x,
          y,
          size,
          text,
          fill,
          bold: !!a.StyleSimulations?.includes('Bold'),
          italic: !!a.StyleSimulations?.includes('Italic'),
          rtl: Number(a.BidiLevel) % 2 === 1,
          sideways: a.IsSideways === 'true',
        };
      }
      case 'Path': {
        const geometry = brush(node, 'Data');
        const outline = shape(a.Data ?? geometry?.attributes.Figures);
        if (!outline) return omit();
        if (geometry?.attributes.FillRule === 'NonZero') outline.rule = 'nonzero';
        const paint = brush(node, 'Fill');
        if (paint && tag(paint) === 'ImageBrush') {
          const image = xpsPart(part, paint.attributes.ImageSource);
          const viewport = rectangle(paint.attributes.Viewport);
          const viewbox = rectangle(paint.attributes.Viewbox);
          if (
            !image ||
            embeddedMember('xps', image) !== 'picture' ||
            !viewport ||
            (!result.pictures.has(image) && result.pictures.size >= 24)
          )
            return omit();
          if (
            a.Stroke ||
            paint.attributes.Transform ||
            (paint.attributes.TileMode && paint.attributes.TileMode !== 'None') ||
            (paint.attributes.Viewbox && !viewbox)
          )
            result.partial = true;
          result.pictures.add(image);
          return { ...common, kind: 'picture', shape: outline, part: image, viewport, viewbox };
        }
        const stroke = solid(brush, node, 'Stroke', 'none');
        const fill =
          paint && tag(paint) === 'LinearGradientBrush' && ++gradients <= 128
            ? gradient(paint)
            : solid(brush, node, 'Fill', 'none');
        const thickness = number(a.StrokeThickness) ?? 1;
        if (stroke === undefined || fill === undefined || thickness < 0 || thickness > 4096)
          return omit();
        return { ...common, kind: 'path', shape: outline, fill, stroke, thickness };
      }
      case 'FixedPage.Resources':
        return;
      default:
        return omit();
    }
  }
  const dictionary = brushes(root);
  result.marks = children(root)
    .map((child) => mark(child, 0, dictionary))
    .filter((item) => item !== undefined);
  return result;
}
