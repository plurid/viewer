import { tr } from '@/domain/language/text';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { useMemo, useState } from 'react';
import { plotCurve, type Curve } from '@/domain/previews/math/curve';

const number = (n: number) => (Number.isFinite(n) ? String(Number(n.toPrecision(5))) : 'undefined');
export function Plot({ curve }: { curve: Curve }) {
  const [extent, change] = useState(5);
  const [probe, move] = useState(0);
  const points = useMemo(() => plotCurve(curve, [-extent, extent]), [curve, extent]);
  const value = curve(probe);
  return (
    <section className="function-plot" aria-label={tr('Plot controls')}>
      <div className="math-bar">
        <label>
          {tr('Domain')}{' '}
          <ChoiceButton
            label={tr('Domain')}
            value={String(extent)}
            choices={[1, 5, 10, 50, 100].map((n) => ({
              value: String(n),
              label: tr('−{n} to {n}', { n }),
            }))}
            onChoose={(value) => {
              change(Number(value));
              move(0);
            }}
          />
        </label>
        <output className="tabular">{'x = ' + number(probe) + ' · y ≈ ' + number(value)}</output>
      </div>
      {points ? (
        <>
          <svg
            role="img"
            aria-label={tr('Function plot')}
            viewBox="0 0 546 250"
            onPointerMove={(event) => {
              const svg = event.currentTarget,
                matrix = svg.getScreenCTM();
              if (!matrix) return;
              const pos = new DOMPoint(event.clientX, event.clientY).matrixTransform(
                matrix.inverse(),
              );
              const x = Math.max(0, Math.min(480, pos.x - 50));
              move(Number(((x / 240 - 1) * extent).toFixed(4)));
            }}
          >
            <g className="math-grid">
              {Array.from({ length: 11 }, (_, i) => (
                <line key={i} x1={50 + 48 * i} y1={12} x2={50 + 48 * i} y2={218} />
              ))}
              {Array.from({ length: 5 }, (_, i) => (
                <line key={i} x1={50} y1={12 + 51.5 * i} x2={530} y2={12 + 51.5 * i} />
              ))}
            </g>
            <line className="math-axis" x1={290} y1={12} x2={290} y2={218} />
            {points.low <= 0 && points.high >= 0 && (
              <line
                className="math-axis"
                x1={50}
                y1={points.ordinate(0)}
                x2={530}
                y2={points.ordinate(0)}
              />
            )}
            {points.paths.map((d, i) => (
              <path className="math-curve" d={d} key={i} />
            ))}
            <text x="45" y="22" textAnchor="end">
              {number(points.high)}
            </text>
            <text x="45" y="218" textAnchor="end">
              {number(points.low)}
            </text>
            <text x="50" y="240">
              {-extent}
            </text>
            <text x="530" y="240" textAnchor="end">
              {extent}
            </text>
            {Number.isFinite(value) && value >= points.low && value <= points.high && (
              <circle cx={points.abscissa(probe)} cy={points.ordinate(value)} r={4} />
            )}
          </svg>
          <input
            type="range"
            min={-extent}
            max={extent}
            step={extent / 240}
            value={probe}
            aria-label={tr('Inspect x')}
            onChange={(event) => move(Number(event.target.value))}
          />
          <p className="muted">{tr('Sampled curve · extreme values may be clipped')}</p>
        </>
      ) : (
        <p className="muted">{tr('No curve to show in this domain.')}</p>
      )}
    </section>
  );
}
