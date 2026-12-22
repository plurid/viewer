import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useRef, useState } from 'react';
import { errorText } from '@/renderer/ui/error-text';
import { archivePasswordLimit, archiveWrongPasswordMessage } from '@/domain/operations/archives';
import type { LockedArchive } from '@/renderer/commands/archives';
import { extractWithPassword } from '@/renderer/commands/archives';
import { Dialog } from '@/renderer/ui/primitives';

/**
 * Asks for the password of an archive that Extract Here met, one archive after another. The
 * password that opened one is tried on the next, so a set with one password asks once.
 */
export function ArchivePasswordDialog({
  archives,
  onClose,
}: {
  archives: readonly LockedArchive[];
  onClose(): void;
}) {
  const [index, setIndex] = useState(0);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Focus after the dialog enters the top layer.
  useEffect(() => input.current?.focus(), [index]);
  const archive = archives[index];
  if (!archive) return null;
  const extract = async () => {
    for (let next = index; next < archives.length; next++) {
      if (await extractWithPassword(archives[next]!, password)) continue;
      if (next > index) {
        setIndex(next);
        setPassword('');
      } else setError(archiveWrongPasswordMessage);
      setBusy(false);
      input.current?.select();
      return;
    }
    onClose();
  };
  return (
    <Dialog
      title={tr('Password for “{name}”', { name: archive.entry.name })}
      onClose={onClose}
      className="name-dialog archive-dialog"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || !password) return;
          setBusy(true);
          setError('');
          extract().catch((failure: unknown) => {
            setError(errorText(failure));
            setBusy(false);
          });
        }}
      >
        <label className="field-label">
          {tr('Password')}
          <input
            ref={input}
            data-autofocus
            type="password"
            autoComplete="off"
            readOnly={busy}
            value={password}
            maxLength={archivePasswordLimit}
            onChange={(event) => {
              setPassword(event.target.value);
              setError('');
            }}
          />
        </label>
        {/* one line in either case, so the buttons stay where they are */}
        {error ? (
          <p className="error" role="alert">
            {trMessage(error)}
          </p>
        ) : (
          <p className="dialog-copy muted">
            {archives.length > 1
              ? tr('Archive {value} of {count}. Viewer doesn’t save the password.', {
                  value: index + 1,
                  count: archives.length,
                })
              : tr('Viewer doesn’t save it.')}
          </p>
        )}
        <footer>
          <button type="button" onClick={onClose}>
            {tr('Cancel')}
          </button>
          <button className="primary" disabled={busy || !password}>
            {tr('Extract')}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
