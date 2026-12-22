import { tr } from '@/domain/language/text';
import { useState } from 'react';
import type { PointerEvent } from 'react';
import { Dialog } from '@/renderer/ui/primitives';
import { keepSignature, keptSignature, type Signature } from './fill-drafts';
import { appendPoint, curvePath, signatureFrom, wholeLine } from './fill-geometry';

const width = 520;
const height = 180;

/** The last signature, as large as the pad comfortably shows it. */
function linesOf(signature: Signature | undefined): number[][] {
  if (!signature) return [];
  const across = Math.min(width * 0.8, (height * 0.7) / signature.height);
  const left = (width - across) / 2;
  const top = (height - across * signature.height) / 2;
  return signature.lines.map((line) =>
    line.map((value, index) => (index % 2 ? top : left) + value * across),
  );
}

/** Where a signature is drawn with the pointer. It is kept in memory until Viewer quits. */
export function SignaturePad({
  onUse,
  onClose,
}: {
  onUse(signature: Signature): void;
  onClose(): void;
}) {
  const [lines, setLines] = useState(() => linesOf(keptSignature()));
  const [drawing, setDrawing] = useState<number[]>();
  const signature = signatureFrom(lines);
  const point = (event: PointerEvent) => [event.nativeEvent.offsetX, event.nativeEvent.offsetY];
  return (
    <Dialog title={tr('Signature')} className="signature-dialog" onClose={onClose}>
      <svg
        className="signature-pad"
        viewBox={`0 0 ${width} ${height}`}
        width={width}
        height={height}
        role="img"
        aria-label={signature ? tr('Your signature') : tr('Draw your signature here')}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          setDrawing(point(event));
        }}
        onPointerMove={(event) => {
          const [x, y] = point(event);
          setDrawing((line) => line && appendPoint(line, x!, y!));
        }}
        onPointerUp={() => {
          if (drawing) setLines([...lines, wholeLine(drawing)]);
          setDrawing(undefined);
        }}
        onPointerCancel={() => setDrawing(undefined)}
      >
        <line
          className="signature-line"
          x1={40}
          x2={width - 40}
          y1={height - 40}
          y2={height - 40}
        />
        {[...lines, ...(drawing ? [drawing] : [])].map((line, index) => (
          <path key={index} d={curvePath(line)} />
        ))}
      </svg>
      <p className="muted">
        {tr(
          'Sign with the trackpad, mouse or pen. Viewer remembers it until you quit, and never saves it on its own.',
        )}
      </p>
      <footer>
        <div className="dialog-secondary-action">
          <button
            type="button"
            disabled={!lines.length}
            onClick={() => {
              setLines([]);
              keepSignature(undefined);
            }}
          >
            {tr('Clear')}
          </button>
        </div>
        <button type="button" onClick={onClose}>
          {tr('Cancel')}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!signature}
          onClick={() => {
            if (!signature) return;
            keepSignature(signature);
            onUse(signature);
          }}
        >
          {tr('Place on Page')}
        </button>
      </footer>
    </Dialog>
  );
}
