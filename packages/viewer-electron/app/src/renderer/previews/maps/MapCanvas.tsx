import { tr } from '@/domain/language/text';
import { Backdrop } from './Backdrop';
import { useMemo, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import type { MapFeature, MapPoint, projectMap } from '@/domain/previews/maps/geometry';

interface View {
  x: number;
  y: number;
  zoom: number;
}
const fit = { x: 400, y: 225, zoom: 1 };
const clamp = (n: number, s: number) => Math.max(0, Math.min(s, n));
function move(v: View, x: number, y: number) {
  return { ...v, x: clamp(v.x + x, 800), y: clamp(v.y + y, 450) };
}
function pathData(kind: MapFeature['kind'], paths: MapPoint[][]) {
  const pair = ([x, y]: MapPoint) => x.toFixed(3) + ' ' + y.toFixed(3);
  return paths
    .map((path) =>
      kind === 'point' || path.length === 1
        ? path.map((p) => 'M' + pair(p) + 'h.001').join('')
        : 'M' + path.map(pair).join('L') + (kind === 'polygon' ? 'Z' : ''),
    )
    .join('');
}
function ruler(metres: number) {
  const base = 10 ** Math.floor(Math.log10(metres));
  const length = (metres / base >= 5 ? 5 : metres / base >= 2 ? 2 : 1) * base;
  return {
    length,
    label:
      length >= 1000
        ? tr('{value} km', { value: length / 1000 })
        : Number(length.toPrecision(2)) + ' m',
  };
}
function position(e: PointerEvent<SVGSVGElement>): MapPoint {
  const box = e.currentTarget.getBoundingClientRect();
  const scale = 1 / Math.max(0.00001, Math.min(box.width / 800, box.height / 450));
  return [(e.clientX - box.x) * scale, (e.clientY - box.y) * scale];
}
export function MapCanvas({
  features,
  projection,
  selected,
  select,
}: {
  features: MapFeature[];
  projection: ReturnType<typeof projectMap>;
  selected: number;
  select(index: number): void;
}) {
  const [view, setView] = useState(fit);
  const { x, y, zoom } = view;
  const paths = useMemo(
    () => projection.paths.map((ps, i) => pathData(features[i]!.kind, ps)),
    [projection, features],
  );
  const drag = useRef<{ point: MapPoint; view: View; feature?: number }>(undefined);
  const width = 800 / zoom,
    height = 450 / zoom;
  const bar = ruler((projection.scale * 125) / zoom);
  const barWidth = (bar.length * zoom) / projection.scale;
  function enlarge(factor: number) {
    setView((v) => ({ ...v, zoom: Math.min(256, Math.max(1, v.zoom * factor)) }));
  }
  function focus() {
    let x1 = 800,
      y1 = 450,
      x2 = 0,
      y2 = 0;
    for (const path of projection.paths[selected]!)
      for (const [a, b] of path) {
        x1 = Math.min(x1, a);
        x2 = Math.max(x2, a);
        y1 = Math.min(y1, b);
        y2 = Math.max(y2, b);
      }
    setView({
      x: (x1 + x2) / 2,
      y: (y1 + y2) / 2,
      zoom: Math.max(1, Math.min(128, 640 / Math.max(1, x2 - x1), 350 / Math.max(1, y2 - y1))),
    });
  }
  const draw = (d: string, i: number) => {
    const item = features[i]!;
    return (
      <path
        key={i}
        data-feature={i}
        d={d}
        className={'map-' + item.kind + (i === selected ? ' selected' : '')}
        strokeWidth={item.kind === 'point' ? 12 : i === selected ? 4 : 2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        fillRule="evenodd"
      >
        <title>{item.name}</title>
      </path>
    );
  };
  return (
    <div className="map-canvas">
      <svg
        viewBox={[x - width / 2, y - height / 2, width, height].join(' ')}
        tabIndex={0}
        role="img"
        aria-label={tr('Map geometry. Use arrow keys to pan and plus or minus to zoom.')}
        onKeyDown={(event) => {
          const dx = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
          const dy = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
          if (dx || dy) setView((v) => move(v, (dx * width) / 10, (dy * height) / 10));
          else if (event.key === '+' || event.key === '=') enlarge(2);
          else if (event.key === '-') enlarge(0.5);
          else if (event.key === 'Home') setView(fit);
          else return;
          event.stopPropagation();
          event.preventDefault();
        }}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          const id = (event.target as Element)
            .closest('[data-feature]')
            ?.getAttribute('data-feature');
          drag.current = { view, point: position(event), feature: id ? Number(id) : undefined };
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const held = drag.current;
          if (!held || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
          const here = position(event),
            dx = held.point[0] - here[0],
            dy = held.point[1] - here[1];
          if (Math.hypot(dx, dy) > 3) held.feature = undefined;
          setView(move(held.view, dx / held.view.zoom, dy / held.view.zoom));
        }}
        onPointerUp={(event) => {
          if (event.isPrimary && drag.current?.feature !== undefined) select(drag.current.feature);
          drag.current = undefined;
        }}
        onLostPointerCapture={() => {
          drag.current = undefined;
        }}
      >
        <Backdrop projection={projection} zoom={zoom} />
        {paths.map((d, i) => (i === selected ? null : draw(d, i)))}
        {draw(paths[selected]!, selected)}
      </svg>
      <Backdrop projection={projection} zoom={zoom} inset />
      <span className="map-credit muted">{tr('Natural Earth')}</span>
      <div className="map-actions">
        <button aria-label={tr('Zoom out')} disabled={zoom <= 1} onClick={() => enlarge(0.5)}>
          −
        </button>
        <button aria-label={tr('Zoom in')} disabled={zoom >= 256} onClick={() => enlarge(2)}>
          +
        </button>
        <button onClick={() => setView(fit)}>{tr('Fit')}</button>
        {features.length > 1 && <button onClick={focus}>{tr('Focus')}</button>}
      </div>

      <span
        className="map-scale"
        style={{ width: 'min(' + barWidth / 8 + 'cqw,' + barWidth / 4.5 + 'cqh)' }}
        title={tr('Approximate distance at the middle latitude')}
      >
        ≈ {bar.label}
      </span>
      <span className="map-north" aria-label={tr('North is up')}>
        ↑ N
      </span>
    </div>
  );
}
