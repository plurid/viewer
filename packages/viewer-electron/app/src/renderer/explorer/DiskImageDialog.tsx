import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useId, useRef, useState } from 'react';
import type { DiskImageFormat } from '@/domain/operations/disk-images';
import {
  diskImageFileName,
  diskImageFormatLabels,
  diskImageFormatNotes,
  diskImageFormats,
  diskImageNameFor,
} from '@/domain/operations/disk-images';
import { errorText } from '@/renderer/ui/error-text';
import { parentPath } from '@/domain/workspaces/planes';
import type { CommandContext } from '@/renderer/commands/registry';
import { operateFrom } from '@/renderer/commands/file-operation';
import { SegmentedControl } from '@/renderer/ui/ChoiceMenu';
import { Dialog } from '@/renderer/ui/primitives';

const formatChoices = diskImageFormats.map((value) => ({
  value,
  label: diskImageFormatLabels[value],
}));

/**
 * NEW DISK IMAGE FROM FOLDER: a name, the folder's own to start with, and a format. Create starts
 * an ordinary job that writes the image beside the folder, under a free name; the folder is read
 * and never changed. Each field keeps what was typed when the other changes.
 */
export function DiskImageDialog({
  context,
  onClose,
}: {
  context: CommandContext;
  onClose(): void;
}) {
  const folder = context.selection[0];
  const initial = diskImageNameFor(folder?.name ?? '');
  const [name, setName] = useState(initial);
  const [format, setFormat] = useState<DiskImageFormat>('compressed');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const noteID = useId();
  // Focus after the dialog enters the top layer, the name selected up to its extension.
  useEffect(() => {
    const field = input.current;
    if (!field) return;
    field.focus();
    field.setSelectionRange(0, initial.lastIndexOf('.'));
  }, [initial]);
  if (!folder) return null;
  const file = diskImageFileName(name);
  return (
    <Dialog
      title={tr('New Disk Image from “{name}”', { name: folder.name })}
      onClose={onClose}
      className="name-dialog disk-image-dialog"
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy || !file) return;
          setBusy(true);
          setError('');
          try {
            await operateFrom(context, {
              kind: 'disk-image',
              name: file,
              destination: parentPath(folder.path),
              imageFormat: format,
            });
            onClose();
          } catch (failure) {
            setError(errorText(failure));
            setBusy(false);
          }
        }}
      >
        <label className="field-label">
          {tr('Name')}
          <input
            ref={input}
            data-autofocus
            readOnly={busy}
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
            maxLength={251}
          />
        </label>
        <div className="field-label">
          {tr('Format')}
          <SegmentedControl
            label={tr('Disk image format')}
            value={format}
            choices={formatChoices}
            onChoose={(value) => setFormat(value as DiskImageFormat)}
          />
        </div>
        {/* two lines from the start, so a longer note never moves the buttons */}
        <p id={noteID} className="dialog-copy muted disk-image-note">
          {diskImageFormatNotes[format]}
        </p>
        {error && (
          <p className="error" role="alert">
            {trMessage(error)}
          </p>
        )}
        <footer>
          <button type="button" onClick={onClose}>
            {tr('Cancel')}
          </button>
          <button className="primary" disabled={busy || !file} aria-describedby={noteID}>
            {tr('Create')}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
