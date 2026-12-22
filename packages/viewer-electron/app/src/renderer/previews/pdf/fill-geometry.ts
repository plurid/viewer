import type { PageViewport } from 'pdfjs-dist';
import type { PDFMark } from '@/domain/previews/documents/pdf-fill';
import type { Signature } from './fill-drafts';

/** A page's own units and the screen's: marks are kept in the page's, whatever its zoom or turn. */
export type Point = readonly [number, number];
type InkMark = Extract<PDFMark, { kind: 'ink' }>;
type TextMark = Extract<PDFMark, { kind: 'text' }>;

export const toPage = (viewport: PageViewport, x: number, y: number): Point =>
  viewport.convertToPdfPoint(x, y) as [number, number];
export const toScreen = (viewport: PageViewport, x: number, y: number): Point =>
  viewport.convertToViewportPoint(x, y) as [number, number];

export interface ScreenBox {
  left: number;
  top: number;
  width: number;
  height: number;
}
/** A page's rectangle as it stands on the screen. */
export function screenBox(viewport: PageViewport, rect: readonly number[]): ScreenBox {
  const [ax, ay] = toScreen(viewport, rect[0]!, rect[1]!);
  const [bx, by] = toScreen(viewport, rect[2]!, rect[3]!);
  return {
    left: Math.min(ax, bx),
    top: Math.min(ay, by),
    width: Math.abs(ax - bx),
    height: Math.abs(ay - by),
  };
}
export function pageBox(viewport: PageViewport, box: ScreenBox): [number, number, number, number] {
  const [ax, ay] = toPage(viewport, box.left, box.top);
  const [bx, by] = toPage(viewport, box.left + box.width, box.top + box.height);
  return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
}
const mapPoints = (points: readonly number[], map: (x: number, y: number) => Point): number[] => {
  const result: number[] = [];
  for (let index = 0; index + 1 < points.length; index += 2)
    result.push(...map(points[index]!, points[index + 1]!));
  return result;
};
/** A mark moved by a distance on the screen. */
export function movedMark(viewport: PageViewport, mark: PDFMark, dx: number, dy: number): PDFMark {
  const [ax, ay] = toPage(viewport, 0, 0);
  const [bx, by] = toPage(viewport, dx, dy);
  const [x, y] = [bx - ax, by - ay];
  if (mark.kind === 'text') return { ...mark, x: mark.x + x, y: mark.y + y };
  if (mark.kind === 'ink')
    return {
      ...mark,
      lines: mark.lines.map((line) => mapPoints(line, (px, py) => [px + x, py + y])),
    };
  return mark;
}
/** The lines' box on the screen, with the width they are drawn in. */
export function inkBox(viewport: PageViewport, mark: InkMark): ScreenBox {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const line of mark.lines)
    for (let index = 0; index + 1 < line.length; index += 2) {
      const [x, y] = toScreen(viewport, line[index]!, line[index + 1]!);
      [left, right] = [Math.min(left, x), Math.max(right, x)];
      [top, bottom] = [Math.min(top, y), Math.max(bottom, y)];
    }
  const edge = (mark.width * viewport.scale) / 2;
  return {
    left: left - edge,
    top: top - edge,
    width: right - left + edge * 2,
    height: bottom - top + edge * 2,
  };
}
/** A drawing or text made larger or smaller, its top left corner on the screen staying put. */
export function scaledMark(viewport: PageViewport, mark: PDFMark, factor: number): PDFMark {
  if (mark.kind === 'text') return { ...mark, size: textSize(mark.size * factor) };
  if (mark.kind !== 'ink') return mark;
  const box = inkBox(viewport, mark);
  const [x, y] = toPage(viewport, box.left, box.top);
  return {
    ...mark,
    width: Math.min(100, Math.max(0.1, mark.width * factor)),
    lines: mark.lines.map((line) =>
      mapPoints(line, (px, py) => [x + (px - x) * factor, y + (py - y) * factor]),
    ),
  };
}
const textSize = (size: number) => Math.min(200, Math.max(4, Math.round(size * 2) / 2));

/** The curve the copy draws through these points, as an SVG path. */
export function inkPath(viewport: PageViewport, line: readonly number[]): string {
  const points = mapPoints(line, (x, y) => toScreen(viewport, x, y));
  return curvePath(points);
}
export function curvePath(points: readonly number[]): string {
  const count = points.length / 2;
  const at = (index: number): Point => [points[index * 2]!, points[index * 2 + 1]!];
  if (!count) return '';
  let path = `M${at(0).join(' ')}`;
  if (count === 1) return `${path} l0 0`;
  if (count === 2) return `${path} L${at(1).join(' ')}`;
  for (let index = 1; index < count - 1; index++) {
    const [cx, cy] = at(index);
    const [nx, ny] = at(index + 1);
    const last = index === count - 2;
    path += ` Q${cx} ${cy} ${last ? nx : (cx + nx) / 2} ${last ? ny : (cy + ny) / 2}`;
  }
  return path;
}
/** Points closer together than the eye tells apart add nothing to a line. */
export function appendPoint(line: number[], x: number, y: number, apart = 1.5): number[] {
  const [lastX, lastY] = [line.at(-2), line.at(-1)];
  if (lastX !== undefined && lastY !== undefined && Math.hypot(x - lastX, y - lastY) < apart)
    return line;
  return [...line, x, y];
}
/** A press without a movement is a dot: a line needs two points. */
export const wholeLine = (line: readonly number[]): number[] =>
  line.length >= 4 ? [...line] : [line[0]!, line[1]!, line[0]! + 0.1, line[1]!];

/** One box for each line of the words selected, from the many the browser reports. */
export function lineBoxes(boxes: readonly ScreenBox[]): ScreenBox[] {
  const lines: ScreenBox[] = [];
  const sorted = boxes
    .filter((box) => box.width > 0.5 && box.height > 0.5)
    .toSorted((a, b) => a.top - b.top || a.left - b.left);
  for (const box of sorted) {
    const line = lines.find((other) => {
      const shared =
        Math.min(other.top + other.height, box.top + box.height) - Math.max(other.top, box.top);
      const apart =
        Math.max(other.left, box.left) - Math.min(other.left + other.width, box.left + box.width);
      return shared > Math.min(other.height, box.height) / 2 && apart < box.height;
    });
    if (!line) {
      lines.push({ ...box });
      continue;
    }
    const right = Math.max(line.left + line.width, box.left + box.width);
    const bottom = Math.max(line.top + line.height, box.top + box.height);
    line.left = Math.min(line.left, box.left);
    line.top = Math.min(line.top, box.top);
    line.width = right - line.left;
    line.height = bottom - line.top;
  }
  return lines;
}

/** Drawn lines as a signature of width 1, without the room around them. */
export function signatureFrom(lines: readonly (readonly number[])[]): Signature | undefined {
  const xs = lines.flatMap((line) => line.filter((_, index) => index % 2 === 0));
  const ys = lines.flatMap((line) => line.filter((_, index) => index % 2 === 1));
  if (!xs.length) return undefined;
  const least = (values: number[]) => values.reduce((a, b) => Math.min(a, b));
  const most = (values: number[]) => values.reduce((a, b) => Math.max(a, b));
  const [left, top] = [least(xs), least(ys)];
  const width = most(xs) - left;
  if (width < 4) return undefined;
  return {
    lines: lines.map((line) => mapPoints(line, (x, y) => [(x - left) / width, (y - top) / width])),
    height: Math.max(0.02, (most(ys) - top) / width),
  };
}
/** A signature as large as fits a box on the screen, in its middle. */
export function placedSignature(
  viewport: PageViewport,
  signature: Signature,
  box: ScreenBox,
  color: string,
  page: number,
): InkMark {
  const width = Math.min(box.width, box.height / signature.height);
  const left = box.left + (box.width - width) / 2;
  const top = box.top + (box.height - width * signature.height) / 2;
  return {
    kind: 'ink',
    page,
    color,
    width: Math.max(0.5, (width / viewport.scale) * 0.012),
    lines: signature.lines.map((line) =>
      mapPoints(line, (x, y) => toPage(viewport, left + x * width, top + y * width)),
    ),
  };
}
export type { InkMark, TextMark };
