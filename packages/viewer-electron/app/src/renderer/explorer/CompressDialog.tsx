import { useEffect, useId, useRef, useState } from 'react';
import type { ArchiveFormat } from '@/domain/operations/archives';
import {
  archiveExtension,
  archiveFileName,
  archiveFormatLabels,
  archiveFormatNotes,
  archiveFormats,
  archivePasswordLimit,
  archivePasswordProblem,
} from '@/domain/operations/archives';
import { errorMessage } from '@/domain/errors';
import { plural } from '@/domain/plural';
import { parentPath } from '@/domain/workspaces/planes';
import { operateFrom } from '@/renderer/commands/file-operation';
import type { CommandContext } from '@/renderer/commands/registry';
import { SegmentedControl } from '@/renderer/ui/ChoiceMenu';
import { Dialog } from '@/renderer/ui/primitives';

const formatChoices = archiveFormats.map((value) => ({ value, label: archiveFormatLabels[value] }));

/** What a password protects, which differs by format. */
const passwordNotes = {
  zip: 'Without it the files don’t open, but their names can be read. Viewer doesn’t save it.',
  '7z': 'Without it neither the files nor their names can be read. Viewer doesn’t save it.',
  'tar.gz': 'Choose ZIP or 7-Zip to protect the archive with a password.',
} as const satisfies Record<ArchiveFormat, string>;

/**
 * COMPRESS AS: a name, a format, and a password for the formats that have one, typed twice since
 * nothing can recover it. Compress starts an ordinary job; the originals are read, never changed.
 */
export function CompressDialog({ context, onClose }: { context: CommandContext; onClose(): void }) {
  const [first] = context.selection;
  const one = context.selection.length === 1;
  const initial = (one ? first?.name : undefined) ?? 'Archive';
  const [name, setName] = useState(initial + archiveExtension('zip'));
  const [format, setFormat] = useState<ArchiveFormat>('zip');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const noteID = useId();
  const passwordNoteID = useId();
  // Focus after the dialog enters the top layer, the name selected up to its extension.
  useEffect(() => {
    input.current?.focus();
    input.current?.setSelectionRange(0, initial.length);
  }, [initial]);
  if (!first) return null;
  const file = archiveFileName(name, format);
  const lockable = format !== 'tar.gz';
  const secret = lockable && password ? password : undefined;
  const problem = secret === undefined ? undefined : archivePasswordProblem(secret, format);
  return (
    <Dialog
      title={
        one ? `Compress “${first.name}”` : `Compress ${plural(context.selection.length, 'Item')}`
      }
      onClose={onClose}
      className="name-dialog archive-dialog"
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy || !file || problem) return;
          if (secret !== undefined && secret !== again) {
            setError('The two passwords are not the same.');
            return;
          }
          setBusy(true);
          setError('');
          try {
            await operateFrom(context, {
              kind: 'compress',
              name: file,
              destination: context.directory ?? parentPath(first.path),
              archiveFormat: format,
              password: secret,
            });
            onClose();
          } catch (failure) {
            setError(errorMessage(failure));
            setBusy(false);
          }
        }}
      >
        <label className="field-label">
          Name
          <input
            ref={input}
            data-autofocus
            readOnly={busy}
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
            maxLength={247}
          />
        </label>
        <div className="field-label">
          Format
          <SegmentedControl
            label="Archive format"
            value={format}
            choices={formatChoices}
            onChoose={(value) => {
              const chosen = value as ArchiveFormat;
              setFormat(chosen);
              setName((typed) => archiveFileName(typed, chosen) ?? typed);
              setError('');
            }}
          />
          <p id={noteID} className="archive-note">
            {archiveFormatNotes[format]}
          </p>
        </div>
        <fieldset
          className="archive-passwords"
          disabled={!lockable}
          aria-describedby={passwordNoteID}
        >
          <label className="field-label">
            Password (optional)
            <input
              type="password"
              autoComplete="new-password"
              readOnly={busy}
              value={lockable ? password : ''}
              maxLength={archivePasswordLimit}
              onChange={(event) => {
                setPassword(event.target.value);
                setError('');
              }}
            />
          </label>
          <label className="field-label">
            Password again
            <input
              type="password"
              autoComplete="new-password"
              readOnly={busy}
              value={lockable ? again : ''}
              maxLength={archivePasswordLimit}
              onChange={(event) => {
                setAgain(event.target.value);
                setError('');
              }}
            />
          </label>
          <p
            id={passwordNoteID}
            className={'archive-note' + (problem || error ? ' error' : '')}
            role={problem || error ? 'alert' : undefined}
          >
            {error || problem || passwordNotes[format]}
          </p>
        </fieldset>
        <footer>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={busy || !file || !!problem || (secret !== undefined && !again)}
            aria-describedby={noteID}
          >
            Compress
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
