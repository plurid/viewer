import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { FileEntry } from '@/domain/contracts';
import { serverThumbnail } from '@/domain/remote/thumbnails';
import { getState } from '@/renderer/state/store';
import { cachedServerThumbnail, requestServerThumbnail } from './server-thumbnails';

/**
 * A server picture's thumbnail, of up to 16 MB (ADR 0023, package 6), once the desktop made it, and
 * `fallback` until then or when it gets none. The request stops when the tile goes: scrolled away,
 * or its folder changed.
 */
export function ServerThumbnail({
  entry,
  fallback,
}: {
  entry: FileEntry;
  fallback: ReactNode;
}): ReactNode {
  const wanted = serverThumbnail(entry);
  const size = getState().settings.settings.previews.thumbnailSize;
  const [url, setURL] = useState(() => (wanted && cachedServerThumbnail(entry, size)) || '');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
    if (!wanted) {
      setURL('');
      return;
    }
    const cached = cachedServerThumbnail(entry, size);
    setURL(cached ?? '');
    if (cached !== undefined) return;
    let live = true;
    const request = requestServerThumbnail(entry, size);
    request.url.then(
      (value) => {
        if (live) setURL(value);
      },
      () => {},
    );
    return () => {
      live = false;
      request.leave();
    };
    // a picture's version is its place, identity, time and size
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.path, entry.identity, entry.modified, entry.size, wanted, size]);
  if (!url || failed) return fallback;
  return <img src={url} alt="" draggable={false} onError={() => setFailed(true)} />;
}
