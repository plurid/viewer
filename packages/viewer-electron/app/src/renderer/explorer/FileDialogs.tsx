import { tr } from '@/domain/language/text';
import { effectiveWindowSettings } from '@/renderer/state/effective-ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CommandContext } from '@/renderer/commands/registry';
import type { FolderActions } from '@/renderer/commands/folder';
import { operateFrom } from '@/renderer/commands/file-operation';
import { DestinationDialog } from '@/renderer/commands/DestinationDialog';
import { FileInformation } from './FileInformation';
import { NetworkSharingDialog } from './NetworkSharing';
import { networkSharingEnabled } from './network-sharing-state';
import { Dialog, NameDialog } from '@/renderer/ui/primitives';
import { GoToFolderDialog } from './GoToFolderDialog';
import type { LockedArchive } from '@/renderer/commands/archives';
import { ArchivePasswordDialog } from './ArchivePasswordDialog';
import { CompressDialog } from './CompressDialog';
import { DiskImageDialog } from './DiskImageDialog';
import { CodeDialog } from './CodeDialog';
import { getState, report, settledJob } from '@/renderer/state/store';
import { useWorkspace } from '@/renderer/workspace/context';
import { OpenWithDialog } from '@/renderer/ui/navigation/OpenWithDialog';
import { RenameActions } from '@/renderer/actions/RenameActions';
import { formatBytes } from '@/domain/files/entries';
import { plural } from '@/domain/plural';
import { untitledFileName } from '@/domain/editing/languages';
import { calculateSize, cancelFolderSize, useFolderSize } from './sizes';
const moveToTrash = async (context: CommandContext) => {
  await operateFrom(context, { kind: 'trash' });
};

/** What a Trash confirmation covers: selected folders are measured in the background
 * (read-only, cancellable) so their full contents are visible before confirming. */
export function TrashContents({ context }: { context: CommandContext }) {
  const folders = context.selection.filter((file) => file.directory).length;
  const paths = useMemo(
    () => [...new Set(context.selection.map((file) => file.path))].sort(),
    [context],
  );
  const size = useFolderSize(paths);
  const initial = useRef(size);
  useEffect(() => {
    if (!folders) return;
    const owned = !initial.current || initial.current.stale;
    if (owned) void calculateSize(context.selection).catch(() => {});
    return () => {
      if (owned) void cancelFolderSize(paths).catch(() => {});
    };
  }, [context, folders, paths]);
  const task = size?.task;
  if (!folders) return null;
  const counted = task?.status === 'running' || task?.status === 'completed';
  const counts = !counted
    ? ''
    : tr('{files} in {folders}, {size}', {
        files: plural(task.files, 'file'),
        folders: plural(task.folders || folders, 'folder'),
        size: formatBytes(task.bytes),
      });
  // Two lines are kept from the start, so the count arriving or growing never moves the buttons
  // under the pointer.
  return (
    <p className="dialog-copy muted" role="status" style={{ minHeight: '2lh' }}>
      {!counted
        ? ''
        : task.status === 'running'
          ? tr('Counting folder contents… {counts}', { counts })
          : tr('Including folder contents: {counts}{unread}.', {
              counts,
              unread: task.skipped
                ? tr(' ({count} not readable)', { count: plural(task.skipped, 'item') })
                : '',
            })}
    </p>
  );
}
/** New Folder with Selection: two ordinary jobs, each with its own Undo. The move
 * targets the folder actually created and only the items as they were chosen. */
export async function groupSelection(context: CommandContext, name: string): Promise<void> {
  const created = await settledJob(
    await operateFrom(context, {
      kind: 'mkdir',
      name,
      destination: context.directory,
    }),
  );
  const folder = created.status === 'completed' ? created.completed[0]?.destination : undefined;
  if (!folder)
    throw new Error(created.errors[0]?.message || tr("Viewer couldn't create the folder."));
  await operateFrom(context, { kind: 'move', destination: folder });
}
function TrashConfirmation({ context, onClose }: { context: CommandContext; onClose(): void }) {
  const submitted = useRef(false);
  const confirm = () => {
    if (submitted.current) return;
    submitted.current = true;
    void moveToTrash(context).catch(report);
    onClose();
  };
  return (
    <Dialog
      title={tr('Move to Trash?')}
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
          {context.selection.length === 1
            ? tr('“{name}” will be moved to the Trash.', {
                name: context.selection[0]?.name ?? '',
              })
            : tr('{count} will be moved to the Trash.', {
                count: plural(context.selection.length, 'item'),
              })}
        </p>
        <TrashContents context={context} />
      </div>
      {/* macOS dialogs show no keycaps: Esc cancels and Return confirms, as anywhere */}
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
/** Physical folders and virtual results share the same file-operation dialogs. */
export function useFileDialogs(): {
  actions: Pick<
    FolderActions,
    | 'dialog'
    | 'destination'
    | 'info'
    | 'trash'
    | 'openWith'
    | 'networkSharing'
    | 'diskImage'
    | 'compressAs'
    | 'unlock'
    | 'qrCode'
  >;
  content: React.ReactNode;
} {
  const workspace = useWorkspace();
  const [name, setName] = useState<{
    kind: 'rename' | 'mkdir' | 'mkfile' | 'group' | 'go-to';
    context: CommandContext;
  }>();
  const [destination, setDestination] = useState<{
    kind: 'copy' | 'move';
    context: CommandContext;
  }>();
  const [info, setInfo] = useState<CommandContext>();
  const [sharing, setSharing] = useState<string>();
  const [applications, setApplications] = useState<CommandContext>();
  const applicationPaths = useMemo(
    () => applications?.selection.map((file) => file.path) || [],
    [applications],
  );
  const [trash, setTrash] = useState<CommandContext>();
  const [diskImage, setDiskImage] = useState<CommandContext>();
  const [compressing, setCompressing] = useState<CommandContext>();
  const [locked, setLocked] = useState<LockedArchive[]>();
  const [qrCode, setQRCode] = useState<CommandContext>();
  return {
    actions: {
      dialog: (kind, context) => setName({ kind, context }),
      diskImage: setDiskImage,
      compressAs: setCompressing,
      unlock: setLocked,
      qrCode: setQRCode,
      destination: (kind, context) => setDestination({ kind, context }),
      info: setInfo,
      networkSharing: async (context) => {
        const file = context.selection[0];
        if (!file?.directory || context.selection.length !== 1) return;
        if (networkSharingEnabled()) setSharing(file.path);
      },
      openWith: setApplications,
      trash: (context) => {
        if (effectiveWindowSettings(getState()).browsing.confirmTrash) setTrash(context);
        else return moveToTrash(context);
      },
    },
    content: (
      <>
        {sharing && <NetworkSharingDialog path={sharing} onClose={() => setSharing(undefined)} />}
        {applications && (
          <OpenWithDialog paths={applicationPaths} onClose={() => setApplications(undefined)} />
        )}
        {name?.kind === 'go-to' && (
          <GoToFolderDialog
            initial={name.context.directory || getState().bootstrap.home}
            onClose={() => setName(undefined)}
            onOpen={(path) =>
              workspace.openPath(path, {
                paneID: name.context.paneID,
                workspaceID: name.context.workspaceID,
              })
            }
          />
        )}
        {name && name.kind !== 'go-to' && (
          <NameDialog
            title={
              name.kind === 'rename'
                ? tr('Rename “{value}”', { value: name.context.selection[0]?.name ?? '' })
                : name.kind === 'mkdir'
                  ? tr('New Folder')
                  : name.kind === 'mkfile'
                    ? tr('New File')
                    : name.kind === 'group'
                      ? tr('New Folder with {count}', {
                          count: plural(name.context.selection.length, 'Item'),
                        })
                      : tr('Go to Folder')
            }
            label={tr('Name')}
            selection={name.kind === 'rename' ? 'stem' : 'all'}
            initial={
              name.kind === 'rename'
                ? name.context.selection[0]?.name
                : name.kind === 'group'
                  ? // Finder's own name for a folder made from a selection
                    tr('New Folder With Items')
                  : name.kind === 'mkfile'
                    ? untitledFileName(
                        effectiveWindowSettings(getState()).browsing.newFileExtension,
                      )
                    : // Finder's: a name to keep or type over, so Create is ready at once
                      tr('untitled folder')
            }
            maxLength={255}
            action={name.kind === 'rename' ? tr('Rename') : tr('Create')}
            secondaryAction={
              name.kind === 'rename'
                ? (busy) => (
                    <RenameActions
                      context={name.context}
                      disabled={busy}
                      onChoose={() => setName(undefined)}
                    />
                  )
                : undefined
            }
            onClose={() => setName(undefined)}
            onSubmit={async (value) => {
              if (name.kind === 'group') await groupSelection(name.context, value);
              else if (name.kind !== 'go-to')
                await operateFrom(name.context, {
                  kind: name.kind,
                  name: value,
                  destination: name.kind === 'rename' ? undefined : name.context.directory,
                });
            }}
          />
        )}
        {destination && (
          <DestinationDialog {...destination} onClose={() => setDestination(undefined)} />
        )}
        {info && (
          <FileInformation entries={[...info.selection]} onClose={() => setInfo(undefined)} />
        )}
        {trash && <TrashConfirmation context={trash} onClose={() => setTrash(undefined)} />}
        {qrCode && <CodeDialog context={qrCode} onClose={() => setQRCode(undefined)} />}
        {compressing && (
          <CompressDialog context={compressing} onClose={() => setCompressing(undefined)} />
        )}
        {locked && <ArchivePasswordDialog archives={locked} onClose={() => setLocked(undefined)} />}
        {diskImage && (
          <DiskImageDialog context={diskImage} onClose={() => setDiskImage(undefined)} />
        )}
      </>
    ),
  };
}
