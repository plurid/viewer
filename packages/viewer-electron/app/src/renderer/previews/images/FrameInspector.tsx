import { useEffect, type ReactNode } from 'react';
import { IconButton, Loading } from '@/renderer/ui/primitives';
import { usePreviewState } from '@/renderer/previews/state';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { useSeries, useSeriesItem } from '@/renderer/previews/binary/use-series';
import { openFrames } from './frame-session';
import { BitmapView } from './BitmapView';
import './frames.css';

function Still({
  session,
  context,
  count,
  frame,
  set,
}: {
  session: ReturnType<typeof openFrames>;
  context: PreviewContext;
  count: number;
  frame: number;
  set(n: number): void;
}) {
  const result = useSeriesItem(
    session,
    0,
    frame - 1,
    context.signal,
    'Viewer couldn’t read this frame.',
  );
  const bitmap = result && 'data' in result ? result.data : undefined;
  const label = 'Frame ' + frame + ' of ' + count;
  const timing = bitmap
    ? bitmap.time.toFixed(3) +
      ' s' +
      (bitmap.duration ? ' · ' + Math.round(bitmap.duration * 1000) + ' ms' : '')
    : '';
  return (
    <div className="still-frame" data-frame={frame}>
      <div className="frame-tools">
        <IconButton
          icon="left"
          label="Previous frame"
          disabled={frame === 1}
          onClick={() => set(frame - 1)}
        />
        <span className="tabular">{label}</span>
        <IconButton
          icon="right"
          label="Next frame"
          disabled={frame === count}
          onClick={() => set(frame + 1)}
        />
        {timing && <span className="muted tabular">{timing}</span>}
        <button onClick={() => set(0)}>Show Animation</button>
      </div>
      {!result ? (
        <Loading label="Reading frame…" />
      ) : 'error' in result ? (
        <p className="inline-warning">{result.error}</p>
      ) : (
        <BitmapView
          context={context}
          bitmap={result.data}
          label={label + ' · ' + timing}
          part={{ kind: 'frame', index: frame }}
        />
      )}
      <input
        type="range"
        min={1}
        max={count}
        step={1}
        value={frame}
        aria-label="Frame"
        aria-valuetext={label}
        onChange={(event) => set(Number(event.target.value))}
      />
    </div>
  );
}

export function FrameInspector({
  context,
  children,
}: {
  context: PreviewContext;
  children: ReactNode;
}) {
  const opened = useSeries(context, openFrames, 'Viewer couldn’t read this animation.');
  const [stored, save] = usePreviewState(context, 'image.frame', 0);
  const target = context.evidence?.anchor;
  useEffect(() => {
    if (target?.kind === 'image' && target.part?.kind === 'frame') save(target.part.index);
  }, [save, target]);
  if (!opened || 'error' in opened || opened.info < 2) return children;
  const count = opened.info;
  if (Number.isInteger(stored) && stored > 0 && stored <= count)
    return (
      <Still session={opened.session} context={context} frame={stored} count={count} set={save} />
    );
  return (
    <div className="animation-view">
      {children}
      <div className="frame-tools">
        <span className="muted">{count} frames</span>
        <button onClick={() => save(1)}>Inspect Frames</button>
      </div>
    </div>
  );
}
