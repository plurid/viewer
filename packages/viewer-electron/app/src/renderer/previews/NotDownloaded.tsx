import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '@/domain/errors';
import { baseName } from '@/domain/workspaces/planes';
import { download } from '@/renderer/explorer/downloads';
import { Empty } from '@/renderer/ui/primitives';

/** In place of a preview that would have to download the file first. */
export function NotDownloaded({ path, onDownloaded }: { path: string; onDownloaded(): void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const waiting = useRef<AbortController>(undefined);
  // a closed preview stops waiting; what iCloud has begun it may still finish
  useEffect(() => () => waiting.current?.abort(), [path]);
  const start = async () => {
    const abort = new AbortController();
    waiting.current = abort;
    setBusy(true);
    setError('');
    try {
      await download([path], abort.signal);
      if (!abort.signal.aborted) onDownloaded();
    } catch (cause) {
      if (!abort.signal.aborted) setError(errorMessage(cause));
    } finally {
      if (waiting.current === abort) setBusy(false);
    }
  };
  const stop = () => {
    waiting.current?.abort();
    setBusy(false);
  };
  return (
    <Empty
      icon="cloud"
      title={busy ? `Downloading “${baseName(path)}”…` : 'Not downloaded to this Mac'}
      detail={
        error ||
        (busy
          ? 'The preview opens when the file is here.'
          : 'The file is in iCloud or with another provider. Viewer downloads it only when you ask.')
      }
    >
      <div className="empty-actions">
        {busy ? (
          <button type="button" onClick={stop}>
            Cancel
          </button>
        ) : (
          <button type="button" className="primary" onClick={() => void start()}>
            Download Now
          </button>
        )}
      </div>
    </Empty>
  );
}
