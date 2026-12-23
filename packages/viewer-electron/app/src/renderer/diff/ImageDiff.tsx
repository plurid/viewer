import { currentLanguage, measured, tr } from '@/domain/language/text';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Resource } from '@/domain/contracts';
import { useViewer } from '@/renderer/state/store';
import { Empty, Loading } from '@/renderer/ui/primitives';
import type { ImageComparisonMode } from './modes';

export default function ImageDiff({
  left,
  right,
  mode,
}: {
  left: Resource | null;
  right: Resource | null;
  mode: ImageComparisonMode;
}) {
  const [position, setPosition] = useState(50);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const limit = useViewer((state) => state.settings.settings.previews.maxImagePixels);
  const width = Math.max(left?.dimensions?.width ?? 0, right?.dimensions?.width ?? 0);
  const height = Math.max(left?.dimensions?.height ?? 0, right?.dimensions?.height ?? 0);
  const missingDimensions = [left, right].some((resource) => resource && !resource.dimensions);
  const tooLarge =
    [left, right].some((resource) => resource && resource.entry.size > 64 * 1024 * 1024) ||
    width * height * 3 > limit;

  useEffect(() => {
    setReady(false);
    setError('');
    if (mode !== 'difference' || missingDimensions || tooLarge) return;
    const controller = new AbortController();
    const worker = new Worker(new URL('./image-diff.worker.ts', import.meta.url), {
      type: 'module',
      name: currentLanguage(),
    });
    let live = true;
    const decode = async (resource: Resource | null) => {
      if (!resource) return null;
      const response = await fetch(resource.url, { signal: controller.signal });
      if (!response.ok) throw new Error(tr("Viewer couldn't read one of the images."));
      return createImageBitmap(await response.blob());
    };
    void Promise.allSettled([decode(left), decode(right)])
      .then((results) => {
        const a = results[0].status === 'fulfilled' ? results[0].value : null;
        const b = results[1].status === 'fulfilled' ? results[1].value : null;
        const failure = results.find((result) => result.status === 'rejected');
        if (failure?.status === 'rejected') {
          a?.close();
          b?.close();
          throw failure.reason;
        }
        if (!live) {
          a?.close();
          b?.close();
          return;
        }
        worker.postMessage(
          { left: a, right: b, width, height, maxPixels: limit },
          [a, b].filter((item): item is ImageBitmap => !!item),
        );
      })
      .catch((failure: Error) => {
        if (live) setError(failure.message);
      });
    worker.onmessage = (event: MessageEvent<{ bitmap?: ImageBitmap; error?: string }>) => {
      if (event.data.error) setError(event.data.error);
      const bitmap = event.data.bitmap;
      if (!bitmap) return;
      const target = canvas.current;
      if (live && target) {
        target.width = bitmap.width;
        target.height = bitmap.height;
        target.getContext('2d')?.drawImage(bitmap, 0, 0);
        setReady(true);
      }
      bitmap.close();
    };
    worker.onerror = () => {
      if (live) setError(tr('Pixel comparison failed. Try another view.'));
    };
    return () => {
      live = false;
      controller.abort();
      worker.terminate();
    };
  }, [left, right, mode, width, height, limit, tooLarge, missingDimensions]);

  if (tooLarge)
    return (
      <Empty
        title={tr('Images too large to compare')}
        detail={tr('Use smaller images, or raise Image pixel limit in Settings → Previews.')}
      />
    );
  if (missingDimensions)
    return (
      <Empty
        title={tr('Image dimensions unavailable')}
        detail={tr('Viewer couldn’t measure this image for comparison.')}
      />
    );
  if (error) return <Empty title={tr("Can't compare these images")} detail={error} />;
  const image = (resource: Resource | null, overlay = false) =>
    resource ? (
      <img
        src={resource.url}
        alt={resource.entry.name}
        draggable={false}
        onError={() => setError(tr('An image could not be decoded.'))}
        style={
          overlay
            ? {
                width: `${(100 * (resource.dimensions?.width ?? width)) / width}%`,
                height: `${(100 * (resource.dimensions?.height ?? height)) / height}%`,
              }
            : undefined
        }
      />
    ) : (
      <span className="muted">{tr('Empty side')}</span>
    );

  return (
    <div className="image-diff">
      <p className="muted">
        {left ? measured(`${left.dimensions?.width} × ${left.dimensions?.height}`) : tr('Empty')}
        {' → '}
        {right ? measured(`${right.dimensions?.width} × ${right.dimensions?.height}`) : tr('Empty')}
      </p>
      {(mode === 'slider' || mode === 'onion') && (
        <label className="image-diff-control">
          {mode === 'slider' ? tr('Divider') : tr('Right opacity')}
          <input
            type="range"
            min={0}
            max={100}
            value={position}
            aria-label={mode === 'slider' ? tr('Comparison divider') : tr('Right image opacity')}
            onChange={(event) => setPosition(Number(event.target.value))}
          />
        </label>
      )}
      {mode === 'difference' ? (
        <>
          {!ready && <Loading label={tr('Comparing pixels…')} />}
          <canvas
            ref={canvas}
            className="image-difference"
            aria-label={tr('Absolute pixel difference')}
          />
        </>
      ) : mode === 'side' ? (
        <div className="image-diff-pair">
          {image(left)}
          {image(right)}
        </div>
      ) : (
        <div
          className="image-diff-overlay"
          style={{ aspectRatio: `${width} / ${height}` } as CSSProperties}
        >
          {image(left, true)}
          <div
            className="image-diff-layer"
            style={
              mode === 'onion'
                ? { opacity: position / 100 }
                : { clipPath: `inset(0 0 0 ${position}%)` }
            }
          >
            {image(right, true)}
          </div>
        </div>
      )}
    </div>
  );
}
