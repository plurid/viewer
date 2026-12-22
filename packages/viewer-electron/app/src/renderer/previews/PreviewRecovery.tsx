import { tr, trMessage } from '@/domain/language/text';
import { previewProblem } from './preview-problem';
import { sameCapturedItem } from '@/domain/files/entries';
import { useState } from 'react';
import type { FileEntry } from '@/domain/contracts';
import { renamedSibling } from '@/domain/previews/recovery';
import { NameDialog, tryAgainLabel } from '@/renderer/ui/primitives';

export function PreviewRecovery({
  path,
  entry,
  retry,
  locate,
  detail,
  inline = false,
}: {
  path: string;
  entry?: FileEntry;
  detail?: string;
  /** Inside an empty state, its actions join that state's row: no bar of its own. */
  inline?: boolean;
  retry(): void;
  locate?(entry: FileEntry): Promise<void> | void;
}) {
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  return (
    <div className={inline ? 'preview-recovery-inline' : 'preview-recovery'} role="status">
      {detail && <span>{tr('{detail} This view keeps the last loaded version.', { detail })}</span>}
      <div className="preview-recovery-actions">
        <button onClick={retry}>{tryAgainLabel}</button>
        {locate && <button onClick={() => setChoosing(true)}>{tr('Locate File…')}</button>}
        {locate && entry?.identity && (
          <button
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setProblem('');
              void window.viewer
                .list(entry.parent)
                .then(async (listing) => {
                  const found = renamedSibling(entry, listing.entries);
                  if (!found)
                    throw new Error(
                      tr(
                        'Viewer found no single renamed file in this folder. Use Locate File… to choose it.',
                      ),
                    );
                  const latest = await window.viewer.stat(found.path);
                  if (!sameCapturedItem(latest, entry))
                    throw new Error(tr('The file changed as Viewer found it. Try again.'));
                  await locate(latest);
                })
                .catch((error) =>
                  setProblem(
                    previewProblem(
                      error,
                      tr("Viewer couldn't find the renamed file in this folder."),
                    ),
                  ),
                )
                .finally(() => setBusy(false));
            }}
          >
            {tr('Find Renamed File')}
          </button>
        )}
      </div>
      {problem && (
        <span className="error" role="alert">
          {trMessage(problem)}
        </span>
      )}
      {choosing && locate && (
        <NameDialog
          title={tr('Locate File')}
          label={tr('File path')}
          initial={path}
          maxLength={32768}
          action={tr('Open')}
          onClose={() => setChoosing(false)}
          onSubmit={async (file) => {
            const target = await window.viewer.stat(file);
            if (target.kind !== 'file')
              throw new Error(tr('Choose a file, not a folder or alias.'));
            await locate(target);
          }}
        />
      )}
    </div>
  );
}
