import { currentLanguage, tr, trMessage } from '@/domain/language/text';
import { useEffect, useRef, useState } from 'react';
import type { FileEntry } from '@/domain/contracts';
import { formatBytes } from '@/domain/files/entries';
import type { ServerTrashItem, ServerTrashListing } from '@/domain/remote/trash';
import { FileName } from '@/renderer/ui/FileName';
import { Icon } from '@/renderer/ui/Icon';
import { Button, Dialog, Loading } from '@/renderer/ui/primitives';
import { listServerTrash, movedItems, putBackFromServerTrash } from './trash';

const messageOf = (error: unknown) =>
  error instanceof Error && error.message ? error.message : tr('The server did not answer.');

/** Asks before items leave their folder for the Trash of the account on the server. */
export function ServerTrashConfirmation({
  entries,
  server,
  onConfirm,
  onClose,
}: {
  entries: readonly FileEntry[];
  /** The server's name, as the plane shows it. */
  server: string;
  onConfirm(): void;
  onClose(): void;
}) {
  const submitted = useRef(false);
  const folders = entries.filter((entry) => entry.directory).length;
  const contents = !folders
    ? ''
    : entries.length === 1
      ? ', with everything in it'
      : ', with everything in the folders';
  const confirm = () => {
    if (submitted.current) return;
    submitted.current = true;
    onConfirm();
    onClose();
  };
  return (
    <Dialog
      title={tr('Move to the Trash on {server}?', { server })}
      onClose={onClose}
      className="trash-confirmation"
      onKeyDown={(event) => {
        if (
          event.key !== 'Enter' ||
          event.repeat ||
          event.nativeEvent.isComposing ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          event.shiftKey
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        confirm();
      }}
    >
      <div className="trash-confirmation-copy">
        <p className="dialog-copy">
          {tr('{movedItems} will be moved to the Trash of your account on {server}{contents}.', {
            movedItems: movedItems({ name: entries[0]?.name ?? '', count: entries.length }),
            server,
            contents,
          })}
        </p>
        <p className="dialog-copy muted">
          {tr('Viewer deletes nothing on a server. Server Trash… lists what can be put back.')}
        </p>
      </div>
      <footer>
        <button className="dialog-keyboard-action" aria-keyshortcuts="Escape" onClick={onClose}>
          {tr('Cancel')}
        </button>
        <button
          className="danger dialog-keyboard-action"
          aria-keyshortcuts="Enter"
          data-autofocus
          onClick={confirm}
        >
          {tr('Move to Trash')}
        </button>
      </footer>
    </Dialog>
  );
}

const folderOf = (file: string) => file.slice(0, file.lastIndexOf('/')) || '/';
/** A record's date as its writer gave it: the record does not say whose clock that was. */
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
/**
 * When an item was removed, on this Mac's clock: the moment its record was written. A record
 * states its time without a zone, so that text is shown only when the server gave no date.
 */
function removed(item: ServerTrashItem): string {
  if (item.removed) return tr(' · removed {format}', { format: dateTime.format(item.removed) });
  if (item.deleted)
    return tr(' · removed {replace}', { replace: item.deleted.replace('T', ' ').slice(0, 16) });
  return '';
}
const iconOf = (item: ServerTrashItem) =>
  item.kind === 'directory' ? 'folder' : item.kind === 'link' ? 'alias' : 'file';

/** What the Trash of the account on a server holds, each item with the place it can go back to. */
export function ServerTrashList({
  connection,
  server,
  onClose,
}: {
  connection: string;
  server: string;
  onClose(): void;
}) {
  const [listing, setListing] = useState<ServerTrashListing>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState<string>();
  useEffect(() => {
    let current = true;
    listServerTrash(connection).then(
      (found) => current && setListing(found),
      (error: unknown) => current && setProblem(messageOf(error)),
    );
    return () => {
      current = false;
    };
  }, [connection]);
  const putBack = (item: ServerTrashItem) => {
    const key = item.root + '/' + item.name;
    setBusy(key);
    setProblem(undefined);
    putBackFromServerTrash(connection, item.root, item.name)
      .then(setListing, (error: unknown) => setProblem(messageOf(error)))
      .finally(() => setBusy(undefined));
  };
  return (
    <Dialog
      title={tr('Trash on {server}', { server })}
      onClose={onClose}
      wide
      className="server-trash-dialog"
    >
      {problem && (
        <p className="inline-warning" role="alert">
          {trMessage(problem)}
        </p>
      )}
      {!listing ? (
        !problem && <Loading label={tr('Reading the Trash…')} />
      ) : listing.items.length ? (
        <ul className="server-trash-items" aria-label={tr('Items in the Trash')}>
          {listing.items.map((item) => (
            <li key={item.root + '/' + item.name}>
              <Icon name={iconOf(item)} size={18} />
              <span className="server-trash-item">
                <FileName name={item.name} className="filename" />
                <small title={item.original}>
                  {item.original
                    ? tr('From {folderOf}', { folderOf: folderOf(item.original) })
                    : tr('Its Trash record does not say where it was')}
                  {removed(item)}
                  {item.size === undefined ? '' : ` · ${formatBytes(item.size)}`}
                </small>
              </span>
              <Button
                variant="secondary"
                disabled={!item.original || busy !== undefined}
                aria-label={tr('Put back {name}', { name: item.name })}
                onClick={() => putBack(item)}
              >
                {tr('Put Back')}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="dialog-copy muted">
          {tr('The Trash of your account on {server} is empty.', { server })}
        </p>
      )}
      {!!listing?.more && (
        <p className="dialog-copy muted" role="status">
          {listing.more === 1
            ? tr('1 more item is in the Trash. The newest are listed.')
            : tr('{more} more items are in the Trash. The newest are listed.', {
                more: listing.more.toLocaleString(currentLanguage()),
              })}
        </p>
      )}
      <p className="dialog-copy muted">
        {tr(
          'An item goes back to the folder it was removed from. Viewer never empties a server’s Trash.',
        )}
      </p>
      <footer>
        <button className="dialog-keyboard-action" aria-keyshortcuts="Escape" onClick={onClose}>
          {tr('Done')}
        </button>
      </footer>
    </Dialog>
  );
}
