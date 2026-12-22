import { tr } from '@/domain/language/text';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { formatBytes } from '@/domain/files/entries';
import { Button } from '@/renderer/ui/primitives';
import './server-copy.css';

/** How far a server file's copy on this Mac has come, and the ID that stops it. */
export interface CopyState {
  cancel: string;
  done: number;
  total: number;
}

/**
 * The copy under way for what a plane holds: `holds` says whether an event's `resource` is the
 * plane's request or resource. A finished copy is no longer shown.
 */
export function useServerCopy(
  holds: (resource: string) => boolean,
): [CopyState | undefined, (copy: CopyState | undefined) => void] {
  const [copy, setCopy] = useState<CopyState>();
  const holder = useRef(holds);
  useEffect(() => {
    holder.current = holds;
  });
  useEffect(
    () =>
      window.viewer.onEvent((event) => {
        if (event.type !== 'remote-preview-progress' || !holder.current(event.resource)) return;
        const { cancel, done, total } = event;
        setCopy(done < total ? { cancel, done, total } : undefined);
      }),
    [],
  );
  return [copy, setCopy];
}

/**
 * A server file copied to this Mac for a reader that needs a file: how far, with **Cancel**. The
 * whole plane while the preview waits for it, a bar under the preview when a reader asked for it.
 */
export function ServerCopy({
  name,
  server,
  copy,
  bar,
  stop,
}: {
  name: string;
  server: string;
  copy: CopyState;
  bar?: boolean;
  stop(): void;
}): ReactNode {
  return (
    <div className={bar ? 'server-copy server-copy-bar' : 'server-copy'} role="status">
      <p>{tr('Copying “{name}” from {server} to this Mac for its preview…', { name, server })}</p>
      <progress max={Math.max(copy.total, 1)} value={copy.done} />
      <span className="muted">
        {tr('{formatBytes} of {formatBytes2}', {
          formatBytes: formatBytes(copy.done),
          formatBytes2: formatBytes(copy.total),
        })}
      </span>
      <Button variant="secondary" onClick={stop}>
        {tr('Cancel')}
      </Button>
    </div>
  );
}
