import { tr } from '@/domain/language/text';
import type { TrashItem } from '@/domain/files/trash';
import { formatBytes, kindLabel } from '@/domain/files/entries';
import { Dialog, PathField } from '@/renderer/ui/primitives';
import { asFile, originUnavailable, trashDate } from './items';

/** Get Info for a Trash item, with its recorded dates and original location. */
export function TrashInformation({
  item,
  busy,
  onClose,
  openOriginal,
  restore,
}: {
  item: TrashItem;
  busy: boolean;
  onClose(): void;
  openOriginal(item: TrashItem): void;
  restore(item: TrashItem): void;
}) {
  return (
    <Dialog
      title={tr('“{name}” Info', { name: item.name })}
      className="trash-info-dialog"
      onClose={onClose}
      closeOnBackdrop
    >
      <dl>
        <dt>{tr('Kind')}</dt>
        <dd>{kindLabel(asFile(item))}</dd>
        <dt>{tr('Size')}</dt>
        <dd>{item.directory ? '--' : formatBytes(item.size)}</dd>
        <dt>{tr('Modified')}</dt>
        <dd>{trashDate(item.modified)}</dd>
        <dt>{item.deleted ? tr('Deleted') : tr('Added to Trash')}</dt>
        <dd>
          {item.deleted
            ? trashDate(item.deleted)
            : item.addedToTrash
              ? // the heading says what this date is: when it arrived, not when it was deleted
                trashDate(item.addedToTrash)
              : tr('Unknown')}
        </dd>
        <dt>{tr('Original location')}</dt>
        <dd>
          {item.originalPath ? (
            <PathField className="trash-original-path" path={item.originalPath} />
          ) : (
            originUnavailable
          )}
        </dd>
        <dt>{tr('Trash location')}</dt>
        <dd>
          <PathField path={item.location} />
        </dd>
      </dl>
      <footer>
        {item.originalPath && (
          <button
            disabled={busy}
            onClick={() => {
              onClose();
              openOriginal(item);
            }}
          >
            {tr('Show Original Folder')}
          </button>
        )}
        <button
          disabled={!window.viewerNative}
          onClick={() => {
            onClose();
            restore(item);
          }}
        >
          {item.originalPath ? tr('Put Back') : tr('Put Back To…')}
        </button>
        <button onClick={onClose}>{tr('Done')}</button>
      </footer>
    </Dialog>
  );
}
