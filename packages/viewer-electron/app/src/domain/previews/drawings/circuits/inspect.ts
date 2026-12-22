import { plural } from '@/domain/plural';
import type { Drawing, DrawingEntity, Point } from '@/domain/previews/drawings/dxf/math';

function contains(path: Point[], point: Point) {
  let inside = false;
  let previous = path.at(-1)!;
  for (const next of path) {
    if (
      next.y > point.y !== previous.y > point.y &&
      point.x < ((previous.x - next.x) * (point.y - next.y)) / (previous.y - next.y) + next.x
    )
      inside = !inside;
    previous = next;
  }
  return inside;
}

export function insidePlot(item: DrawingEntity, point: Point) {
  if (!item.plot?.fill) return false;
  let inside = contains(item.points, point);
  for (const path of item.plot.holes ?? []) if (contains(path, point)) inside = !inside;
  return inside;
}

export function circuitIndex(drawing: Drawing) {
  const groups = new Map<string, DrawingEntity[]>();
  function add(name: string, item: DrawingEntity) {
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(item);
  }
  for (const item of drawing.entities) {
    if (item.plot?.ref) add('Component ' + item.plot.ref, item);
    if (item.plot?.net) add('Net ' + item.plot.net, item);
  }
  const collator = new Intl.Collator('en', { numeric: true });
  return [...groups]
    .sort(([a], [b]) => collator.compare(a, b))
    .map(([label, items]) => {
      const layers = [...new Set(items.map((item) => item.layer))];
      const connections = [
        ...new Set(
          items.flatMap((item) =>
            label.startsWith('Net ') ? (item.plot?.ref ?? []) : (item.plot?.net ?? []),
          ),
        ),
      ];
      const length = items.reduce(
        (sum, item) =>
          ['Track', 'Arc'].includes(item.type) && item.plot?.net ? sum + (item.length ?? 0) : sum,
        0,
      );
      const features = [
        plural(items.length, 'object'),
        length > 0 && Number(length.toFixed(4)) + ' mm of drawn tracks',
        layers.length && layers.join(', '),
        connections.length &&
          (label.startsWith('Net ') ? 'Components ' : 'Nets ') +
            connections.slice(0, 32).join(', ') +
            (connections.length > 32 ? '…' : ''),
      ];
      const description = features.filter(Boolean).join(' · ');
      return {
        label,
        value: label,
        detail: features[0] as string,
        description,
        layers,
        ids: items.map((item) => item.id),
      };
    });
}
