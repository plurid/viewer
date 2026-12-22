import { tr } from '@/domain/language/text';
import { useState } from 'react';
import { reconstructionCredentialID } from '@/domain/canvases/reconstruction';
import type { SettingsSnapshot } from '@/domain/services';
import { errorText } from '@/renderer/ui/error-text';
import { Disclosure } from '@/renderer/ui/Disclosure';

export function ReconstructionSettings({
  snapshot,
  error,
}: {
  snapshot: SettingsSnapshot;
  error(message: string): void;
}) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const configured = snapshot.credentials.includes(reconstructionCredentialID);
  const save = async (value: string) => {
    setBusy(true);
    try {
      await window.viewer.reconstructionKey(value);
      setKey('');
    } catch (value) {
      error(errorText(value));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Disclosure
      variant="row"
      summary={tr('3D reconstruction')}
      meta={
        configured
          ? tr('Meta SAM 3D Objects · fal connected')
          : tr('Meta SAM 3D Objects · set up fal')
      }
    >
      <p className="settings-note">
        {tr(
          'Reconstruct a textured 3D mesh from a photo and a reviewed object mask. fal hosts this Meta model and bills your fal account separately. Each generation asks before sending the selected images.',
        )}
      </p>
      <label className="settings-row">
        <span>
          {tr('fal API key')}
          <small>{tr('Saved encrypted by macOS.')}</small>
        </span>
        <input
          type="password"
          value={key}
          autoComplete="off"
          placeholder={configured ? tr('Replace saved key') : tr('Enter fal API key')}
          onChange={(event) => setKey(event.target.value)}
        />
      </label>
      <div className="settings-actions">
        <button disabled={busy || !key.trim()} onClick={() => void save(key.trim())}>
          {tr('Save Key')}
        </button>
        {configured && (
          <button disabled={busy} onClick={() => void save('')}>
            {tr('Disconnect fal')}
          </button>
        )}
      </div>
    </Disclosure>
  );
}
