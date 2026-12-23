import { tr, trMessage } from '@/domain/language/text';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Volume } from '@/domain/files/volumes';
import { formatBytes } from '@/domain/files/entries';
import { whileVisible } from '@/renderer/app/while-visible';
import { Dialog, IconButton, Loading } from '@/renderer/ui/primitives';
import { Icon } from '@/renderer/ui/Icon';
import { errorText } from '@/renderer/ui/error-text';
export function Volumes({
  onClose,
  open,
}: {
  onClose(): void;
  open(path: string): Promise<boolean>;
}) {
  const [volumes, setVolumes] = useState<Volume[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const live = useRef(true),
    sequence = useRef(0);
  const refresh = useCallback(async (clearError = false) => {
    const ticket = ++sequence.current;
    try {
      const volumes = await window.viewer.volumesList();
      if (live.current && ticket === sequence.current) {
        setVolumes(volumes);
        if (clearError) setError('');
      }
    } catch (value) {
      if (live.current && ticket === sequence.current) setError(errorText(value));
    } finally {
      if (live.current && ticket === sequence.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    const requests = sequence;
    live.current = true;
    void refresh();
    const stop = whileVisible(() => void refresh(), 5000);
    return () => {
      live.current = false;
      // Invalidate replies to requests started before closing.
      requests.current++;
      stop();
    };
  }, [refresh]);
  return (
    <Dialog title={tr('Volumes')} onClose={onClose} className="volumes-dialog">
      <div className="dialog-copy">
        <p className="muted">
          {tr(
            'Open a disk or network volume. macOS may ask you to choose it before Viewer can read its files.',
          )}
        </p>
        {loading && <Loading label={tr('Loading volumes…')} />}
        {error && (
          <p role="alert" className="error">
            {trMessage(error)}
          </p>
        )}
        {!loading && !volumes.length && <p className="muted">{tr('No volumes available.')}</p>}
        <div className="volume-list">
          {volumes.map((volume) => (
            <div key={volume.path} className="volume-row">
              <Icon name="drive" size={24} />
              <button
                className="volume-open"
                disabled={!!busy}
                title={volume.path}
                onClick={async () => {
                  setBusy(volume.path);
                  try {
                    if (await open(volume.path)) onClose();
                  } catch (value) {
                    setError(errorText(value));
                  } finally {
                    setBusy('');
                  }
                }}
              >
                <strong>{volume.name}</strong>
                <small>
                  {volume.total
                    ? tr('{formatBytes} available of {formatBytes2}', {
                        formatBytes: formatBytes(volume.available),
                        formatBytes2: formatBytes(volume.total),
                      })
                    : volume.path}
                  {volume.readOnly ? tr(' · Read-only') : ''}
                </small>
              </button>
              {volume.ejectable && (
                <IconButton
                  icon="eject"
                  label={tr('Eject {name}', { name: volume.name })}
                  disabled={!!busy}
                  onClick={async () => {
                    setBusy(volume.path);
                    try {
                      await window.viewer.volumeEject(volume.path);
                      await refresh(true);
                    } catch (value) {
                      setError(errorText(value));
                    } finally {
                      setBusy('');
                    }
                  }}
                />
              )}
            </div>
          ))}
        </div>
        <footer>
          <button onClick={() => void refresh(true)} disabled={!!busy}>
            {busy ? tr('Waiting for files to close…') : tr('Refresh')}
          </button>
          <button onClick={onClose}>{tr('Done')}</button>
        </footer>
      </div>
    </Dialog>
  );
}
