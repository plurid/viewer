import { parseXML, type XMLNode } from '@/domain/previews/data/xml';
import type { Coordinate, MapSink } from './geometry';

import { content, elements, field, tag } from '@/domain/previews/data/elements';
const number = (s?: string) => (s?.trim() ? Number(s) : NaN);

export function readRoutes(text: string, extension: 'gpx' | 'kml', sink: MapSink) {
  const root = parseXML(new TextEncoder().encode(text));
  if (tag(root) !== extension) throw new Error('Incorrect map type.');
  if (extension === 'gpx') {
    const point = (node: XMLNode) =>
      sink.point(
        number(node.attributes.lon),
        number(node.attributes.lat),
        number(field(node, 'ele')),
      );
    for (const item of elements(root)) {
      const name = field(item, 'name');
      const details: [string, string][] = [];
      for (const label of ['desc', 'time', 'type']) {
        const detail = field(item, label);
        if (detail) details.push([label, detail.slice(0, 300)]);
      }
      if (tag(item) === 'wpt') sink.add({ name, details, kind: 'point', paths: [[point(item)]] });
      if (tag(item) === 'rte')
        sink.add({ name, details, kind: 'line', paths: [elements(item, 'rtept').map(point)] });
      if (tag(item) === 'trk') {
        const paths = elements(item, 'trkseg')
          .map((seg) => elements(seg, 'trkpt').map(point))
          .filter((p) => p.length);
        if (paths.length) sink.add({ name, details, kind: 'line', paths });
        else sink.omit();
      }
    }
    return;
  }
  function coords(value: string, separator: RegExp | string): Coordinate {
    const [lon, lat, alt] = value.split(separator);
    return sink.point(number(lon), number(lat), number(alt));
  }
  const path = (node: XMLNode) =>
    field(node, 'coordinates')
      .split(/\s+/)
      .map((s) => coords(s, ','));
  function visit(node: XMLNode, parent = '') {
    const name = field(node, 'name') || parent;
    const meta = { name, details: [] };
    switch (tag(node)) {
      case 'kml':
      case 'Document':
      case 'Folder':
      case 'Placemark':
      case 'MultiGeometry':
      case 'MultiTrack':
        for (const child of elements(node)) visit(child, name);
        break;
      case 'Point':
        sink.add({ ...meta, kind: 'point', paths: [path(node)] });
        break;
      case 'LineString':
      case 'LinearRing':
        sink.add({ ...meta, kind: 'line', paths: [path(node)] });
        break;
      case 'Track':
        sink.add({
          ...meta,
          kind: 'line',
          paths: [elements(node, 'coord').map((x) => coords(content(x), /\s+/))],
        });
        break;
      case 'Polygon': {
        const paths = elements(node)
          .filter((c) => ['outerBoundaryIs', 'innerBoundaryIs'].includes(tag(c)))
          .flatMap((c) => elements(c, 'LinearRing').map(path));
        sink.add({ ...meta, kind: 'polygon', paths });
        break;
      }
      case 'NetworkLink':
      case 'GroundOverlay':
      case 'Model':
      case 'ScreenOverlay':
        sink.omit();
    }
  }
  visit(root);
}
