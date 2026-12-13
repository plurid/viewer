import { readGeographicJSON } from './json';
import { readRoutes } from './routes';

/** Longitude and latitude in degrees, with optional elevation in metres. */
export type Coordinate = [number, number, number?];
export interface MapFeature {
  name: string;
  kind: 'point' | 'line' | 'polygon';
  paths: Coordinate[][];
  details: [string, string][];
}
export interface MapDocument {
  features: MapFeature[];
  omitted: number;
}
export interface MapSink {
  add(feature: MapFeature): void;
  omit(): void;
  point(longitude: number, latitude: number, height?: number): Coordinate;
  spend(count: number): void;
}
const limited = () => new Error('The map exceeds the preview limit.');
const invalid = () => new Error('Unsupported map coordinates.');
export function readMap(text: string, extension: string): MapDocument {
  if (text.length > 4_000_000) throw limited();
  const result: MapDocument = { features: [], omitted: 0 };
  let remaining = 80_000,
    segments = 0;
  const sink: MapSink = {
    omit() {
      result.omitted++;
    },
    spend(n) {
      remaining -= n;
      if (remaining < 0) throw limited();
    },
    add(feature) {
      if (result.features.length >= 3000 || (segments += feature.paths.length) > 16_000)
        throw limited();
      if (!feature.paths.length || feature.paths.some((p) => !p.length)) throw invalid();
      if (feature.kind === 'polygon') {
        for (const path of feature.paths) {
          const a = path[0]!,
            b = path.at(-1)!;
          if (path.length < 4 || a[0] !== b[0] || a[1] !== b[1]) throw invalid();
        }
      }
      result.features.push({
        ...feature,
        name: feature.name.trim().slice(0, 320) || 'Feature ' + (result.features.length + 1),
      });
    },
    point(x, y, h) {
      this.spend(1);
      if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90)
        throw invalid();
      return h !== undefined && Number.isFinite(h) ? [x, y, h] : [x, y];
    },
  };
  if (extension === 'gpx' || extension === 'kml') readRoutes(text, extension, sink);
  else readGeographicJSON(text, sink);
  if (!result.features.length) throw invalid();
  return result;
}

const radians = Math.PI / 180;
const radius = 6371008.8;
function metres(a: Coordinate, b: Coordinate) {
  const half = (v: number) => Math.sin((v * radians) / 2) ** 2;
  const h =
    half(a[1] - b[1]) + Math.cos(a[1] * radians) * Math.cos(b[1] * radians) * half(a[0] - b[0]);
  return 2 * radius * Math.asin(Math.sqrt(Math.min(1, h)));
}
export function featureMetrics(feature: MapFeature) {
  let points = 0,
    distance = 0,
    low = Infinity,
    high = -Infinity;
  for (const path of feature.paths) {
    let previous: Coordinate | undefined;
    for (const point of path) {
      if (point[2] !== undefined) {
        low = Math.min(low, point[2]);
        high = Math.max(high, point[2]);
      }
      if (previous && feature.kind !== 'point') distance += metres(previous, point);
      previous = point;
      points++;
    }
  }
  return { points, distance, elevation: low === Infinity ? undefined : { low, high } };
}
export type MapPoint = [number, number];

/** Place the wrapping seam at the widest gap between longitudes so a track can cross 180°. */
export function projectMap(features: MapFeature[]) {
  let south = 90,
    north = -90;
  const longitudes: number[] = [];
  for (const { paths } of features)
    for (const path of paths)
      for (const [x, y] of path) {
        longitudes.push(x);
        south = Math.min(south, y);
        north = Math.max(north, y);
      }
  longitudes.sort((a, b) => a - b);
  let west = longitudes[0]!,
    gap = 360 + west - longitudes.at(-1)!;
  for (let i = 1; i < longitudes.length; i++) {
    const step = longitudes[i]! - longitudes[i - 1]!;
    if (step > gap) {
      gap = step;
      west = longitudes[i]!;
    }
  }
  const span = 360 - gap,
    mid = (north + south) / 2;
  const aspect = Math.max(0.001, Math.cos(mid * radians));
  const unit =
    span < 1e-10 && north === south
      ? 0.035
      : Math.max((span * aspect) / 704, (north - south) / 354, 0.0000001);
  const x = (value: number) =>
    (((value < west ? value + 360 : value) - west - span / 2) * aspect) / unit + 400;
  const y = (value: number) => (mid - value) / unit + 225;
  const paths = features.map((f) =>
    f.paths.map((path) => path.map(([lon, lat]): MapPoint => [x(lon), y(lat)])),
  );
  const scale = unit * radians * radius;
  return {
    paths,
    widthMetres: scale * 800,
    scale,
    longitude: west + span / 2,
    latitude: mid,
    aspect,
    unit,
  };
}
