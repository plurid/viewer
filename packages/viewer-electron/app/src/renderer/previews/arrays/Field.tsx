import { tr } from '@/domain/language/text';
import { useEffect, useRef } from 'react';
import type { CSSProperties, KeyboardEvent, MouseEvent } from 'react';
import type { GridInfo, GridSlice } from '@/domain/previews/arrays/grid';

export type Palette = 'Color' | 'Grayscale';
const stops = [
  [26, 19, 62],
  [54, 66, 136],
  [25, 125, 148],
  [44, 175, 134],
  [155, 214, 89],
  [250, 235, 96],
] as const;
function draw(canvas: HTMLCanvasElement, slice: GridSlice, palette: Palette, invert: boolean) {
  const paint = canvas.getContext('2d');
  if (!paint) return;
  const image = paint.createImageData(canvas.width, canvas.height);
  const { min, max, values } = slice;
  const pixels = image.data;
  for (let i = 0; i < values.length; i++) {
    const n = values[i]!;
    if (!Number.isFinite(n)) continue;
    const normal = max === min ? 0.5 : (n - min) / (max - min);
    const t = invert ? 1 - normal : normal;
    const pos = i * 4;
    if (palette === 'Grayscale') {
      pixels[pos] = pixels[pos + 1] = pixels[pos + 2] = 255 * t;
    } else {
      const index = Math.max(0, Math.min(1, t)) * (stops.length - 1);
      const p = Math.min(stops.length - 2, Math.floor(index));
      const a = stops[p]!,
        b = stops[p + 1]!;
      for (let c = 0; c < 3; c++) pixels[pos + c] = a[c]! + (b[c]! - a[c]!) * (index - p);
    }
    pixels[pos + 3] = 255;
  }
  paint.putImageData(image, 0, 0);
}

function line(slice: GridSlice) {
  const { values, min, max } = slice;
  const points: string[] = [];
  let gap = true;
  for (let i = 0; i < values.length; i++) {
    const value = values[i]!;
    if (!Number.isFinite(value)) {
      gap = true;
      continue;
    }
    const y = min === max ? 50 : 98 - 96 * ((value - min) / (max - min));
    points.push((gap ? 'M' : 'L') + (i + 0.5) + ' ' + y);
    gap = false;
  }
  return points.join(' ');
}
export interface Cell {
  x: number;
  y: number;
}
export function Field({
  info,
  slice,
  position,
  palette,
  choose,
}: {
  info: GridInfo;
  slice: GridSlice;
  position: Cell;
  palette: Palette;
  choose(cell: Cell): void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { width, height } = info;
  const { x, y } = position;
  const plot = height === 1 && width > 1;
  useEffect(() => {
    if (ref.current) draw(ref.current, slice, palette, !!info.inverted);
  }, [slice, palette, info]);
  const mark = (x: number, y: number) =>
    choose({ x: Math.min(width - 1, Math.max(x, 0)), y: Math.min(height - 1, Math.max(y, 0)) });
  const click = (event: MouseEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    mark(
      Math.floor(((event.clientX - rect.left) * width) / rect.width),
      Math.floor(((event.clientY - rect.top) * height) / rect.height),
    );
    event.currentTarget.focus();
  };
  const key = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const step = event.shiftKey ? 10 : 1;
    switch (event.key) {
      case 'ArrowLeft':
        mark(x - step, y);
        break;
      case 'ArrowRight':
        mark(x + step, y);
        break;
      case 'ArrowUp':
        mark(x, y - step);
        break;
      case 'ArrowDown':
        mark(x, y + step);
        break;
      case 'Home':
        mark(0, y);
        break;
      case 'End':
        mark(width - 1, y);
        break;
      default:
        return;
    }
    event.stopPropagation();
    event.preventDefault();
  };
  return (
    <div className="array-display">
      <div
        className="array-field"
        role="group"
        tabIndex={0}
        aria-label={tr('Array values')}
        title={tr(
          'Click a value. Use the arrow keys to move one point, or Shift and an arrow to move ten.',
        )}
        onClick={click}
        onKeyDown={key}
        style={{ '--ratio': plot ? 2.5 : width / height } as CSSProperties}
      >
        {plot ? (
          <svg
            role="img"
            aria-label={tr('Data series')}
            viewBox={'0 0 ' + width + ' 100'}
            preserveAspectRatio="none"
          >
            <path
              d={line(slice)}
              vectorEffect="non-scaling-stroke"
              strokeWidth="1.5"
              stroke="currentColor"
              fill="none"
            />
          </svg>
        ) : (
          <canvas ref={ref} width={width} height={height} aria-label={info.label} />
        )}
        <span
          className={plot ? 'array-rule' : 'array-reticle'}
          aria-hidden="true"
          style={{
            left: ((x + 0.5) * 100) / width + '%',
            top: plot ? 0 : ((y + 0.5) * 100) / height + '%',
          }}
        />
      </div>
    </div>
  );
}
