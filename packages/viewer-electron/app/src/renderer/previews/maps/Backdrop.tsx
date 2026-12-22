import { tr } from '@/domain/language/text';
import topology from 'world-atlas/countries-110m.json';
import { readMap, type projectMap } from '@/domain/previews/maps/geometry';

// Generalized Natural Earth boundaries for orientation. Never request tiles for a local file.
const reference = readMap(
  JSON.stringify({ ...topology, objects: { countries: topology.objects.countries } }),
  'topojson',
);
const outlines = reference.features
  .map((f) =>
    f.paths
      .map(
        (path) =>
          'M' + path.map(([lon, lat]) => lon.toFixed(3) + ' ' + lat.toFixed(3)).join('L') + 'Z',
      )
      .join(''),
  )
  .join('');
const longitude = (x: number) => ((x + 540) % 360) - 180;

export function Backdrop({
  projection,
  zoom,
  inset = false,
}: {
  projection: ReturnType<typeof projectMap>;
  zoom: number;
  inset?: boolean;
}) {
  const { unit, aspect, latitude } = projection;
  const centre = longitude(projection.longitude);
  const local = projection.widthMetres / zoom < 500_000;
  if (inset !== local) return null;
  if (local) {
    return (
      <svg
        className="map-locator"
        viewBox="-180 -90 360 180"
        aria-label={tr('Location on the world map')}
        role="img"
      >
        <path d={outlines} transform="scale(1,-1)" fillRule="evenodd" />
        <circle cx={centre} cy={-latitude} r="9" />
      </svg>
    );
  }
  return (
    <g
      className="map-coast"
      transform={
        'translate(400,225) scale(' +
        aspect / unit +
        ',' +
        -1 / unit +
        ') translate(' +
        -centre +
        ',' +
        -latitude +
        ')'
      }
    >
      {[-360, 0, 360].map((offset) => (
        <path
          key={offset}
          d={outlines}
          fillRule="evenodd"
          vectorEffect="non-scaling-stroke"
          transform={'translate(' + offset + ',0)'}
        />
      ))}
    </g>
  );
}
