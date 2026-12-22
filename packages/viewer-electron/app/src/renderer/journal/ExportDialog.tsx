import { tr, trMessage } from '@/domain/language/text';
import { useState } from 'react';
import type { JournalExportPreview } from '@/domain/journal/events';
import { formatBytes } from '@/domain/files/entries';
import { errorText } from '@/renderer/ui/error-text';
import { Dialog } from '@/renderer/ui/primitives';
import { plural } from '@/domain/plural';

export function ExportDialog({
  preview,
  onClose,
}: {
  preview: JournalExportPreview;
  onClose(): void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Dialog
      title={tr('Export Journal')}
      onClose={() => {
        if (!busy) onClose();
      }}
      wide
      className="journal-export"
    >
      <p>
        {tr('{count} · {formatBytes} · JSON', {
          count: plural(preview.count, 'event'),
          formatBytes: formatBytes(preview.bytes),
        })}
      </p>
      <p>
        {tr(
          'This is exactly what is saved. It holds workspace, plane and task IDs, and no file names, paths, chats or terminal output.',
        )}
      </p>
      {preview.truncated && (
        <p>{tr('Only the newest 2,000 events. Narrow the filters to export others.')}</p>
      )}
      <textarea
        aria-label={tr('Journal export preview')}
        value={preview.text}
        readOnly
        spellCheck={false}
      />
      {error && (
        <p className="error" role="alert">
          {trMessage(error)}
        </p>
      )}
      <footer>
        <button type="button" disabled={busy} onClick={onClose}>
          {tr('Cancel')}
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              if (await window.viewer.journalExport(preview.id)) onClose();
            } catch (error) {
              setError(errorText(error));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? tr('Saving…') : tr('Save Export…')}
        </button>
      </footer>
    </Dialog>
  );
}
