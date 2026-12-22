import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import { ServerItemPreview } from '@/renderer/remote/ServerItemPreview';
import { PreviewHost } from './PreviewHost';
import { HeldPreviewHiddenContext } from './held-context';

type HostProps = Omit<ComponentProps<typeof PreviewHost>, 'path' | 'resource'>;

/** A preview shows something real: no progress left, and a picture, canvas or some text. */
export function previewShows(element: Element): boolean {
  if (element.querySelector('.loading')) return false;
  if ([...element.querySelectorAll('canvas')].some((canvas) => canvas.width > 0)) return true;
  if (
    [...element.querySelectorAll('img')].some((image) => image.complete && image.naturalWidth > 0)
  )
    return true;
  return (element.textContent ?? '').trim().length > 20;
}

/** How long the next preview may load out of sight before it shows its own progress. */
const holdLimit = 1000;

interface Layer {
  id: number;
  path: string;
  bytes?: number;
}

/**
 * Moving to another file keeps the shown preview until the next one has something to show, so
 * the preview never goes blank between files. The next one loads out of sight, each with its own
 * file access; the earlier one is closed when the next is revealed.
 */
export function HeldPreview({
  path,
  bytes,
  ...props
}: HostProps & {
  path: string;
  /** The file's size, which decides whether a server's is read before it is asked for. */
  bytes?: number;
}) {
  const [layers, setLayers] = useState<Layer[]>(() => [{ id: 0, path, bytes }]);
  const counter = useRef(1);
  // before paint, so the change of path never shows a frame without the held preview
  useLayoutEffect(() => {
    setLayers((current) =>
      current.at(-1)!.path === path
        ? current
        : // the shown preview stays; a file passed over on the way is dropped
          [current[0]!, { id: counter.current++, path, bytes }],
    );
    // the size a file was selected with
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);
  const waiting = layers.length > 1 ? layers.at(-1) : undefined;
  const incoming = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!waiting) return;
    const started = performance.now();
    let frame = 0;
    const check = () => {
      const element = incoming.current;
      if (element && (previewShows(element) || performance.now() - started > holdLimit)) {
        setLayers((current) => current.slice(-1));
        return;
      }
      frame = requestAnimationFrame(check);
    };
    frame = requestAnimationFrame(check);
    return () => cancelAnimationFrame(frame);
  }, [waiting]);
  return (
    <div className="held-preview">
      {layers.map((layer) => {
        const hidden = layer === waiting;
        return (
          <div
            key={layer.id}
            ref={hidden ? incoming : undefined}
            className={hidden ? 'held-preview-layer held-preview-waiting' : 'held-preview-layer'}
            aria-hidden={hidden || undefined}
          >
            <HeldPreviewHiddenContext value={hidden}>
              {hasRemoteLocationScheme(layer.path) ? (
                <ServerItemPreview
                  path={layer.path}
                  bytes={layer.bytes}
                  active={props.active ?? true}
                  interactive={props.interactive ?? true}
                  quick={props.quick}
                  within={props.within}
                  renderFooter={props.renderFooter}
                />
              ) : (
                <PreviewHost path={layer.path} {...props} />
              )}
            </HeldPreviewHiddenContext>
          </div>
        );
      })}
    </div>
  );
}
