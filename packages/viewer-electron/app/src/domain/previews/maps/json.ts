import type { Coordinate, MapSink } from './geometry';

type ObjectValue = Record<string, unknown>;
function object(item: unknown): ObjectValue {
  if (!item || typeof item !== 'object' || Array.isArray(item))
    throw new Error('Invalid map feature.');
  return item as ObjectValue;
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error('Missing coordinates.');
  return value;
}
function pair(value: unknown) {
  const [x, y, z] = list(value);
  if (typeof x !== 'number' || typeof y !== 'number') throw new Error('Invalid position.');
  return [x, y, typeof z === 'number' ? z : undefined] as const;
}
function description(properties: unknown, name: string) {
  const meta = properties ? object(properties) : {};
  const value = meta.name ?? meta.NAME ?? meta.title ?? meta.label;
  const details: [string, string][] = [];
  for (const [key, property] of Object.entries(meta)) {
    if (details.length >= 24) break;
    if (typeof property === 'object' || value === property) continue;
    details.push([key.slice(0, 100), String(property).slice(0, 300)]);
  }
  return { name: typeof value === 'string' ? value : name, details };
}

export function readGeographicJSON(text: string, sink: MapSink) {
  const root = object(JSON.parse(text));
  const topological = root.type === 'Topology';
  const arcs = topological ? list(root.arcs) : [];
  const quantization = topological && root.transform ? object(root.transform) : undefined;
  const [sx, sy] = quantization ? pair(quantization.scale) : [1, 1];
  const [tx, ty] = quantization ? pair(quantization.translate) : [0, 0];
  const point = (value: unknown): Coordinate => {
    const [x, y, z] = pair(value);
    return sink.point(x * sx + tx, y * sy + ty, z);
  };
  const path = (value: unknown): Coordinate[] => {
    if (!topological) return list(value).map(point);
    const coords: Coordinate[] = [];
    for (const ref of list(value)) {
      if (typeof ref !== 'number' || !Number.isSafeInteger(ref))
        throw new Error('Invalid arc index.');
      const positions = list(arcs[ref >= 0 ? ref : -1 - ref]);
      if (positions.length < 2) throw new Error('Incomplete arc.');
      let x = 0,
        y = 0;
      const segment = positions.map((item) => {
        const [u, v, z] = pair(item);
        x = quantization ? x + u : u;
        y = quantization ? y + v : v;
        return sink.point(x * sx + tx, y * sy + ty, z);
      });
      if (ref < 0) segment.reverse();
      if (coords.length) {
        const prev = coords.at(-1)!;
        if (prev[0] !== segment[0]![0] || prev[1] !== segment[0]![1])
          throw new Error('Disconnected arcs.');
        coords.pop();
      }
      for (const p of segment) coords.push(p);
    }
    return coords;
  };
  function visit(
    value: unknown,
    level: number,
    fallback = '',
    inherited?: ReturnType<typeof description>,
  ): void {
    if (level > 32) throw new Error('Too many nested map features.');
    if (value === null) return sink.omit();
    const item = object(value);
    const coords = item.coordinates;
    const lines = topological ? item.arcs : coords;
    const meta = inherited && !item.properties ? inherited : description(item.properties, fallback);
    switch (item.type) {
      case 'FeatureCollection':
        for (const f of list(item.features)) visit(f, level + 1);
        break;
      case 'Feature': {
        const id =
          typeof item.id === 'number' || typeof item.id === 'string'
            ? String(item.id).slice(0, 80)
            : '';
        visit(item.geometry, level + 1, id, { ...meta, name: meta.name || id });
        break;
      }
      case 'GeometryCollection':
        for (const g of list(item.geometries)) visit(g, level + 1, meta.name, meta);
        break;
      case 'Point':
        sink.add({ ...meta, kind: 'point', paths: [[point(coords)]] });
        break;
      case 'MultiPoint':
        sink.add({ ...meta, kind: 'point', paths: [list(coords).map(point)] });
        break;
      case 'LineString':
        sink.add({ ...meta, kind: 'line', paths: [path(lines)] });
        break;
      case 'MultiLineString':
        sink.add({ ...meta, kind: 'line', paths: list(lines).map(path) });
        break;
      case 'Polygon':
        sink.add({ ...meta, kind: 'polygon', paths: list(lines).map(path) });
        break;
      case 'MultiPolygon':
        for (const shape of list(lines))
          sink.add({ ...meta, kind: 'polygon', paths: list(shape).map(path) });
        break;
      default:
        sink.omit();
    }
  }
  if (topological) {
    for (const [name, item] of Object.entries(object(root.objects))) visit(item, 1, name);
  } else visit(root, 1);
}
