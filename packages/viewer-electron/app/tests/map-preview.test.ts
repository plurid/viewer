import { expect, it } from 'vitest';
import { readMap, projectMap, featureMetrics } from '../src/domain/previews/maps/geometry';

it('fits ordered GeoJSON coordinates across the date line and computes short geodesic distances', () => {
  const data = readMap(
    JSON.stringify({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { name: 'Ferry', operator: 'Local' },
          geometry: {
            type: 'LineString',
            coordinates: [
              [179.9, 0, 0],
              [-179.9, 0, 5],
            ],
          },
        },
        {
          type: 'Feature',
          properties: { name: 'Stop' },
          geometry: { type: 'Point', coordinates: [-179.8, 0] },
        },
      ],
    }),
    'geojson',
  );
  expect(data.features.map((f) => f.name)).toEqual(['Ferry', 'Stop']);
  expect(featureMetrics(data.features[0]!).distance).toBeCloseTo(22239, 0);
  expect(featureMetrics(data.features[0]!).elevation).toEqual({ low: 0, high: 5 });
  const fit = projectMap(data.features);
  expect(fit.widthMetres).toBeLessThan(40000);
  expect(fit.paths[0]![0]![1]![0]).toBeGreaterThan(fit.paths[0]![0]![0]![0]);
});
it('keeps holes, multi-geometries and transformed reversed TopoJSON arcs', () => {
  const data = readMap(
    JSON.stringify({
      type: 'Topology',
      objects: {
        routes: {
          type: 'GeometryCollection',
          geometries: [
            { type: 'LineString', arcs: [0, -2], properties: { name: 'Road' } },
            {
              type: 'MultiPoint',
              coordinates: [
                [0, 0],
                [0, 20],
              ],
            },
            { type: 'Polygon', arcs: [[2], [3]] },
          ],
        },
      },
      arcs: [
        [
          [0, 0],
          [1, 1],
        ],
        [
          [2, 2],
          [-1, -1],
        ],
        [
          [0, 0],
          [6, 0],
          [0, 6],
          [-6, -6],
        ],
        [
          [1, 1],
          [1, 0],
          [0, 1],
          [-1, -1],
        ],
      ],
      transform: { scale: [0.5, 0.5], translate: [10, 20] },
    }),
    'topojson',
  );
  expect(data.features[0]?.paths).toEqual([
    [
      [10, 20],
      [10.5, 20.5],
      [11, 21],
    ],
  ]);
  expect(data.features[1]?.paths[0]).toEqual([
    [10, 20],
    [10, 30],
  ]);
  expect(data.features[2]?.paths).toHaveLength(2);
});
it('keeps GPX segments apart, reads elevation and ignores linked KML content', () => {
  const gpx = readMap(
    '<gpx><trk><name>Promenade</name><trkseg><trkpt lat="0" lon="0"><ele>-5</ele></trkpt><trkpt lat="0" lon="0.001"><ele>25</ele></trkpt></trkseg><trkseg><trkpt lat="80" lon="0"/><trkpt lat="80" lon="0.001"/></trkseg></trk></gpx>',
    'gpx',
  );
  expect(gpx.features[0]?.name).toBe('Promenade');
  expect(featureMetrics(gpx.features[0]!)).toMatchObject({
    points: 4,
    elevation: { low: -5, high: 25 },
  });
  expect(featureMetrics(gpx.features[0]!).distance).toBeCloseTo(130.5, 0);
  const kml = readMap(
    '<k:kml><k:NetworkLink><k:Link><href>https://invalid.example</href></k:Link></k:NetworkLink><k:Placemark><k:name>Park &amp; fountain</k:name><k:Point><k:coordinates>-58.1,23,1</k:coordinates></k:Point></k:Placemark></k:kml>',
    'kml',
  );
  expect(kml.features).toMatchObject([{ name: 'Park & fountain', paths: [[[-58.1, 23, 1]]] }]);
});
it('refuses unprojectable coordinates, XML entities, excessive geometry and repeated arcs', () => {
  for (const [text, ext] of [
    ['{"type":"Point","coordinates":[10,100]}', 'geojson'],
    ['{"type":"Point","coordinates":[1,null]}', 'geojson'],
    ['<!DOCTYPE kml [<!ENTITY file SYSTEM "file:///test">]><kml/>', 'kml'],
    ['<gpx><wpt lat="" lon="1"/></gpx>', 'gpx'],
    [JSON.stringify({ type: 'MultiPoint', coordinates: Array(90000).fill([0, 1]) }), 'geojson'],
    [
      JSON.stringify({
        type: 'Topology',
        objects: { a: { type: 'LineString', arcs: Array(1000).fill(0) } },
        arcs: [Array(1000).fill([0, 0])],
      }),
      'topojson',
    ],
  ] as const)
    expect(() => readMap(text, ext)).toThrow();
});

it('starts an isolated pin at a regional scale for offline orientation', () => {
  const map = readMap('{"type":"Point","coordinates":[2.3,48.8]}', 'geojson');
  expect(projectMap(map.features).widthMetres).toBeGreaterThan(1_000_000);
});
