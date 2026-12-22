import { distance, type PlotStyle, type Point } from '@/domain/previews/drawings/dxf/math';
import {
  arc,
  coordinate,
  degrees,
  invalid,
  polygon,
  rectangle,
  transform,
  type Plot,
} from './plot';
import { atom, child, children, tag, type Form } from './sexpr';

export const value = (form: Form | undefined, index = 1, fallback?: number) => {
  const number = atom(form, index);
  if (!number && fallback !== undefined) return fallback;
  if (!number || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u.test(number)) throw invalid();
  return coordinate(Number(number));
};

export const origin = { x: 0, y: 0 };
export function frame(at?: Form, yDown = true) {
  const center = at ? { x: value(at), y: -value(at, 2) } : origin;
  const angle = value(at, 3, 0) * degrees;
  return (point: Form | undefined) =>
    transform(center, angle, value(point), (yDown ? -1 : 1) * value(point, 2));
}
export type Frame = ReturnType<typeof frame>;
export const position = frame();

export function through(start: Point, mid: Point, end: Point) {
  const x = mid.x - start.x,
    y = mid.y - start.y;
  const u = end.x - start.x,
    v = end.y - start.y;
  const det = 2 * (x * v - y * u);
  if (Math.abs(det) < 1e-14) throw invalid();
  const a = x * x + y * y,
    b = u * u + v * v;
  const center = { x: start.x + (a * v - b * y) / det, y: start.y + (x * b - u * a) / det };
  return arc(start, end, center, det < 0);
}

export const palette = (layer: string) => {
  if (layer === 'Edge.Cuts') return '#989028';
  if (layer.endsWith('.Cu'))
    return layer === 'F.Cu' ? '#da5543' : layer === 'B.Cu' ? '#357cce' : '#9a69bc';
  if (layer.endsWith('.Mask')) return '#a34d92';
  if (layer.endsWith('.Paste')) return '#849199';
  if (/CrtYd|Courtyard/u.test(layer)) return '#a96195';
  if (/Fab/u.test(layer)) return '#69818e';
  if (layer.startsWith('B.')) return '#448691';
  return undefined;
};

export function shape(
  plot: Plot,
  form: Form,
  point: Frame,
  extra: PlotStyle = {},
  defaultLayer?: string,
) {
  const what = tag(form).replace(/^(?:fp|gr)_/u, '');
  const layer = atom(child(form, 'layer')) || defaultLayer || 'Graphics';
  const width = value(child(child(form, 'stroke'), 'width') ?? child(form, 'width'), 1, 0);
  const fill = ['yes', 'solid', 'outline', 'background'].includes(
    atom(child(form, 'fill')) || atom(child(child(form, 'fill'), 'type')),
  );
  const style = {
    layer,
    color: palette(layer),
    width: fill && width === -0.000001 ? 0 : width,
    ...extra,
  };
  if (what === 'poly' || what === 'polyline' || what === 'polygon' || what === 'filled_polygon') {
    const pts = child(form, 'pts');
    if (!pts) throw invalid();
    const points = children(pts, 'xy').map(point);
    if (points.length < 2) return;
    if (child(pts, 'arc')) plot.warnings.add('Curved polygon boundaries are simplified.');
    plot.add({
      type: what === 'filled_polygon' ? 'Copper zone' : 'Outline',
      points,
      fill: what === 'filled_polygon' || fill,
      closed: what !== 'polyline',
      ...style,
    });
  } else if (what === 'circle') {
    const center = point(child(form, 'center'));
    const radius = child(form, 'radius')
      ? value(child(form, 'radius'))
      : distance(center, point(child(form, 'end')));
    plot.add({
      type: 'Circle',
      center,
      radius,
      length: 2 * Math.PI * radius,
      points: polygon(center, 2 * radius, 72),
      fill,
      closed: true,
      ...style,
    });
  } else if (['line', 'segment', 'arc', 'rect', 'rectangle'].includes(what)) {
    const a = child(form, 'start'),
      b = child(form, 'end');
    const start = point(a),
      end = point(b);
    if (what === 'arc') {
      const mid = child(form, 'mid');
      const angle = value(child(form, 'angle'), 1, 0) * degrees;
      if (mid) plot.add({ type: 'Arc', ...through(start, point(mid), end), ...style });
      else if (angle) {
        const last = transform(start, -angle, end.x - start.x, end.y - start.y);
        plot.add({ type: 'Arc', ...arc(end, last, start, angle > 0), ...style });
      } else throw invalid();
    } else if (what === 'rect' || what === 'rectangle') {
      const p1 = point(['xy', atom(b), atom(a, 2)]),
        p2 = point(['xy', atom(a), atom(b, 2)]);
      plot.add({ type: 'Rectangle', points: [start, p1, end, p2], closed: true, fill, ...style });
    } else
      plot.add({ type: what === 'segment' ? 'Track' : 'Line', points: [start, end], ...style });
  } else plot.warnings.add('Some graphics are omitted.');
}
export function padOutline(
  kind: string,
  center: Point,
  w: number,
  h: number,
  angle: number,
  ratio: number,
) {
  if (kind === 'circle') return polygon(center, w);
  return rectangle(
    center,
    w,
    h,
    angle,
    kind === 'oval' ? Math.min(w, h) / 2 : kind === 'roundrect' ? Math.min(w, h) * ratio : 0,
  );
}
