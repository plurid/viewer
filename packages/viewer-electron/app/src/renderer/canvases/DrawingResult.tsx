import { currentLanguage, tr } from '@/domain/language/text';
import { useMemo } from 'react';
import { prepareCanvasDrawing } from '@/domain/canvases/drawing';

const number = new Intl.NumberFormat(currentLanguage(), { maximumFractionDigits: 3 });

export function DrawingResult({ content }: { content: string }) {
  const { drawing, measurement } = useMemo(() => prepareCanvasDrawing(content), [content]);
  const { min, max } = drawing.bounds;
  const width = max.x - min.x;
  const height = max.y - min.y;
  const inset = Math.max(width, height) * 0.08;
  return (
    <figure className="canvas-drawing-result">
      <svg
        role="img"
        aria-label={tr('Cutting drawing preview')}
        viewBox={`${min.x - inset} ${-max.y - inset} ${width + inset * 2} ${height + inset * 2}`}
      >
        <g transform="scale(1 -1)" fill="none" stroke="currentColor">
          {drawing.entities.map((entity) => (
            <path
              key={entity.id}
              vectorEffect="non-scaling-stroke"
              d={
                entity.points
                  .map((point, index) => `${index ? 'L' : 'M'}${point.x},${point.y}`)
                  .join(' ') + (entity.closed ? ' Z' : '')
              }
            />
          ))}
        </g>
      </svg>
      <figcaption>
        <strong>{tr('Drawing dimensions')}</strong>
        <dl>
          <div>
            <dt>{tr('Width')}</dt>
            <dd>{tr('{format} mm', { format: number.format(measurement.width) })}</dd>
          </div>
          <div>
            <dt>{tr('Height')}</dt>
            <dd>{tr('{format} mm', { format: number.format(measurement.height) })}</dd>
          </div>
          <div>
            <dt>{tr('Outlines')}</dt>
            <dd>{measurement.outlines.length}</dd>
          </div>
          <div>
            <dt>{tr('Holes')}</dt>
            <dd>{measurement.holes.length}</dd>
          </div>
          {measurement.holes.map((hole) => (
            <div key={hole.number}>
              <dt>{tr('Hole {number}', { number: hole.number })}</dt>
              <dd>
                {hole.approximate ? '≈ ' : ''}
                {tr('Ø {format} mm', { format: number.format(hole.diameter) })}
              </dd>
            </div>
          ))}
          {measurement.cutouts.length > 0 && (
            <div>
              <dt>{tr('Cutouts')}</dt>
              <dd>{measurement.cutouts.length}</dd>
            </div>
          )}
        </dl>
      </figcaption>
    </figure>
  );
}
