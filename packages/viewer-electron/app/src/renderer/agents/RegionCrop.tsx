import { tr } from '@/domain/language/text';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import {
  cropDimensions,
  regionFromPoints,
  wholeArea,
  type Area,
  type ObservationFrame,
  type Position,
} from '@/domain/agents/observation';
import type { ModelImage } from '@/domain/models/images';

export function RegionImage({ picture, alt }: { picture: ModelImage; alt: string }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    const url = URL.createObjectURL(
      new Blob([new Uint8Array(picture.data)], { type: picture.type }),
    );
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [picture]);
  return <img alt={alt} src={src} draggable={false} />;
}
function point(event: PointerEvent<HTMLButtonElement>): Position {
  const rect = event.currentTarget.getBoundingClientRect();
  const clamp = (n: number) => Math.max(0, Math.min(1, n));
  return [
    clamp((event.clientX - rect.x) / rect.width),
    clamp((event.clientY - rect.y) / rect.height),
  ];
}
const percent = (value: number) => Math.round(value * 10000) / 100 + '%';

export function RegionCrop({
  frame,
  area,
  change,
}: {
  frame: ObservationFrame;
  area: Area;
  change(area: Area): void;
}) {
  const drag = useRef<{ start: Position; pointer: number }>(undefined);
  const [drawing, setDrawing] = useState<Area>();
  const box = drawing ?? area;
  const size = frame.sourceSize ?? frame;
  const pixels = cropDimensions(box, size.width, size.height);
  return (
    <>
      <div className="region-preview">
        <button
          type="button"
          className="region-crop"
          aria-label={tr('Adjust region')}
          aria-describedby="region-dimensions region-keys"
          onPointerDown={(event) => {
            if (event.button !== 0 || drag.current) return;
            event.currentTarget.focus({ preventScroll: true });
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { start: point(event), pointer: event.pointerId };
          }}
          onPointerMove={(event) => {
            if (drag.current?.pointer === event.pointerId)
              setDrawing(regionFromPoints(drag.current.start, point(event)));
          }}
          onPointerCancel={() => {
            drag.current = undefined;
            setDrawing(undefined);
          }}
          onLostPointerCapture={() => {
            drag.current = undefined;
            setDrawing(undefined);
          }}
          onPointerUp={(event) => {
            if (drag.current?.pointer !== event.pointerId) return;
            const next = regionFromPoints(drag.current.start, point(event));
            drag.current = undefined;
            setDrawing(undefined);
            const bounds = cropDimensions(next, size.width, size.height);
            if (bounds.width >= 3 && bounds.height >= 3) change(next);
          }}
          onKeyDown={(e) => {
            const dx = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
            const dy = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
            if (!dx && !dy) return;
            e.preventDefault();
            e.stopPropagation();
            const step = e.altKey ? 1 : 10;
            const x = (dx * step) / size.width,
              y = (dy * step) / size.height;
            if (e.shiftKey)
              change({
                ...area,
                width: Math.min(1 - area.x, Math.max(3 / size.width, area.width + x)),
                height: Math.min(1 - area.y, Math.max(3 / size.height, area.height + y)),
              });
            else
              change({
                ...area,
                x: Math.max(0, Math.min(1 - area.width, area.x + x)),
                y: Math.max(0, Math.min(1 - area.height, area.y + y)),
              });
          }}
        >
          <RegionImage picture={frame.picture} alt={tr('Local snapshot')} />
          <span
            className="region-outline"
            style={{
              left: percent(box.x),
              top: percent(box.y),
              width: percent(box.width),
              height: percent(box.height),
            }}
          />
        </button>
      </div>
      <div className="region-line">
        <span id="region-dimensions" aria-live="polite">
          {tr('{width} × {height} px · Left {x} · Top {y}', {
            width: pixels.width,
            height: pixels.height,
            x: pixels.x,
            y: pixels.y,
          })}
        </span>
        <button disabled={area.width === 1 && area.height === 1} onClick={() => change(wholeArea)}>
          {tr('Reset Region')}
        </button>
      </div>
      <p id="region-keys">
        {tr(
          'Drag to select. Arrow keys move the region. Hold Shift to resize or Option for one pixel.',
        )}
      </p>
    </>
  );
}
