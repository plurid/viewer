import { useEffect, useState } from 'react';
import { tr, trMessage } from '@/domain/language/text';
import type { FileViewerStatus } from '@/domain/files/file-viewer';
import { errorText } from '@/renderer/ui/error-text';

/** Show in Finder from other apps: a macOS default rather than a setting of Viewer's own. */
export function FileViewerSetting() {
  const [status, setStatus] = useState<FileViewerStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ask = async (action: 'status' | 'on' | 'off') => {
    setBusy(true);
    setError('');
    try {
      setStatus(await window.viewer.fileViewer(action));
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => void ask('status'), []);
  if (!status?.available && !error) return null;
  return (
    <>
      <h2>{tr('Other apps')}</h2>
      <label className="settings-row">
        <span>{tr('Show in Finder opens Viewer')}</span>
        <input
          type="checkbox"
          disabled={busy || !status}
          checked={!!status?.active}
          onChange={(event) => void ask(event.target.checked ? 'on' : 'off')}
        />
      </label>
      <p className="settings-note">
        {status?.other
          ? tr('Another app has this now: {app}. Turning it on here replaces it.', {
              app: status.other,
            })
          : tr(
              'Files other apps send are shown selected in their folder. Files you open from Finder still open. An app may need to be reopened first.',
            )}
      </p>
      {error && (
        <p className="error" role="alert">
          {trMessage(error)}
        </p>
      )}
    </>
  );
}
