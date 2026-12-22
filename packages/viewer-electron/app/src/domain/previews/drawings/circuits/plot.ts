import { ReaderRefusal } from '@/domain/previews/reader-problem';
import {
  distance,
  pathLength,
  type Bounds,
  type Drawing,
  type DrawingEntity,
  type PlotStyle,
  type Point,
} from '@/domain/previews/drawings/dxf/math';

export const complex = () => new ReaderRefusal('This circuit drawing is too complex to preview.');
export const invalid = () =>
  new ReaderRefusal('The circuit drawing contains invalid coordinates or geometry.');
export const unsupported = () =>
  new ReaderRefusal('Viewer could not find a supported circuit drawing in this file.');
export function coordinate(n: number) {
  if (!Number.isFinite(n) || Math.abs(n) > 1e6) throw invalid();
  return n;
}
export function dimension(n: number) {
  if (coordinate(n) <= 0) throw invalid();
  return n;
}
export const degrees = Math.PI / 180;
export function transform(origin: Point, angle: number, x: number, y: number): Point {
  const c = Math.cos(angle),
    s = Math.sin(angle);
  return { x: origin.x + c * x - s * y, y: origin.y + s * x + c * y };
}
export function rectangle(center: Point, width: number, height: number, angle = 0, radius = 0) {
  const w = dimension(width) / 2,
    h = dimension(height) / 2;
  const r = Math.min(w, h, Math.max(radius, 0));
  const points: Point[] = [];
  for (let i = 0; i < 4; i++) {
    const x = (w - r) * (i === 0 || i === 3 ? 1 : -1);
    const y = (h - r) * (i < 2 ? 1 : -1);
    if (!r) points.push(transform(center, angle, x, y));
    else
      for (let j = 0; j <= 6; j++) {
        const t = ((i + j / 6) * Math.PI) / 2;
        points.push(transform(center, angle, x + r * Math.cos(t), y + r * Math.sin(t)));
      }
  }
  return points;
}
export function polygon(center: Point, diameter: number, count = 32, angle = 0) {
  if (!Number.isInteger(count) || count < 3 || count > 512) throw invalid();
  const r = dimension(diameter) / 2;
  return Array.from({ length: count }, (_, i) =>
    transform(center, angle + (2 * Math.PI * i) / count, r, 0),
  );
}
export function arc(start: Point, end: Point, center: Point, clockwise: boolean, tolerance = 0) {
  const radius = dimension(distance(start, center));
  const a = Math.atan2(start.y - center.y, start.x - center.x);
  let angle = Math.atan2(end.y - center.y, end.x - center.x) - a;
  if (angle <= 0 && !clockwise) angle += 2 * Math.PI;
  if (angle >= 0 && clockwise) angle -= 2 * Math.PI;
  const change = distance(center, end) - radius;
  if (Math.abs(change) > Math.max(tolerance, 1e-8)) throw invalid();
  const length = Math.abs(angle) * (radius + change / 2);
  const n = Math.min(256, Math.max(3, Math.ceil(Math.abs(angle) * 12), Math.ceil(length)));
  const points = [start];
  for (let i = 1; i < n; i++)
    points.push(transform(center, a + (angle * i) / n, radius + (change * i) / n, 0));
  points.push(end);
  return { points, radius, length, center };
}

interface Item extends PlotStyle {
  type: string;
  layer: string;
  points: Point[];
  color?: string;
  text?: DrawingEntity['text'];
  closed?: boolean;
  center?: Point;
  radius?: number;
  length?: number;
  approximate?: boolean;
}
const emptyBox = (): Bounds => ({
  min: { x: Infinity, y: Infinity },
  max: { x: -Infinity, y: -Infinity },
});
function include(box: Bounds, point: Point, margin = 0) {
  box.min.x = Math.min(box.min.x, coordinate(point.x) - margin);
  box.min.y = Math.min(box.min.y, coordinate(point.y) - margin);
  box.max.x = Math.max(box.max.x, point.x + margin);
  box.max.y = Math.max(box.max.y, point.y + margin);
}

export class Plot {
  private objects: DrawingEntity[] = [];
  private bounds = emptyBox();
  private layers = new Map<string, number>();
  private vertices = 0;
  private labels = 0;
  readonly warnings = new Set<string>();
  constructor(private format: string) {}
  add({
    type,
    layer,
    points,
    closed,
    center,
    color,
    radius,
    length,
    text,
    approximate,
    ...plot
  }: Item) {
    if (points.length < 2) throw invalid();
    if (plot.width !== undefined && coordinate(plot.width) < 0) throw invalid();
    this.vertices += points.length + (plot.holes?.reduce((sum, path) => sum + path.length, 0) ?? 0);
    this.labels += text?.value.length ?? 0;
    this.labels +=
      layer.length +
      (plot.description?.length ?? 0) +
      (plot.ref?.length ?? 0) +
      (plot.net?.length ?? 0);
    this.layers.set(layer, (this.layers.get(layer) ?? 0) + 1);
    if (
      this.layers.size > 200 ||
      layer.length > 200 ||
      this.vertices > 1_500_000 ||
      this.objects.length >= 100000 ||
      this.labels > 10_000_000
    )
      throw complex();
    const bounds = emptyBox();
    for (const point of points) include(bounds, point, (plot.width ?? 0) / 2);
    for (const hole of plot.holes ?? [])
      for (const point of hole) {
        coordinate(point.x);
        coordinate(point.y);
      }
    include(this.bounds, bounds.min);
    include(this.bounds, bounds.max);
    const snaps: DrawingEntity['snaps'] = [];
    if (center) snaps.push({ point: center, kind: 'Center' });
    else if (!plot.fill) {
      snaps.push(
        { point: points[0]!, kind: 'Endpoint' },
        { point: points.at(-1)!, kind: 'Endpoint' },
      );
      if (closed && points.length <= 8)
        for (const point of points.slice(1, -1)) snaps.push({ point, kind: 'Endpoint' });
    }
    this.objects.push({
      id: String(this.objects.length + 1),
      text,
      type,
      layer,
      color,
      approximate,
      points,
      snaps,
      bounds,
      plot,
      closed: !!(closed || plot.fill),
      radius,
      length:
        length ??
        (plot.fill || text
          ? undefined
          : pathLength(points) + (closed ? distance(points.at(-1)!, points[0]!) : 0)),
    });
  }
  finish(): Drawing {
    if (!this.objects.length) throw unsupported();
    return {
      format: this.format,
      entities: this.objects,
      units: 4,
      layers: [...this.layers].map(([name, count]) => ({ name, count, visible: true })),
      bounds: this.bounds,
      warnings: [...this.warnings],
    };
  }
}
