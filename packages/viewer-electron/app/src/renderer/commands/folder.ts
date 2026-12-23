import { tr } from '@/domain/language/text';
import { openInApp } from '@/renderer/state/recent-files';
import { actionCommands } from '@/renderer/actions/commands';
import { columnCommands } from './columns';
import { folderCommandPath } from './folder-target';
import { copyPathCommand } from './copy-path';
import { calculateSize } from '@/renderer/explorer/sizes';
import { reloadFolder } from '@/renderer/explorer/useFolder';
import { browseSession, updateBrowseSession } from '@/renderer/workspace/sessions';
import { showsColumns } from '@/domain/preferences/folder-presentation';
import type { FileEntry } from '@/domain/contracts';
import { parentPath, baseName } from '@/domain/workspaces/planes';
import { convertibleImage, inConversionFormat } from '@/domain/operations/image-conversions';
import {
  allTagged,
  colorTagID,
  colorTags,
  informationChanges,
  tagsWith,
} from '@/domain/files/information';
import type { FileTag } from '@/domain/files/information';
import { copyChecksums } from '@/renderer/explorer/checksum';
import { downloadItems } from '@/renderer/explorer/downloads';
import { lockItems } from '@/renderer/explorer/locking';
import {
  activeWorkspace,
  favorite,
  getState,
  historyNavigate,
  navigate,
  previewSelection,
  quickPreview,
  refreshClipboard,
  pasteClipboard,
  report,
  settledJob,
  folderPresentation,
  updateFolderPresentation,
  updatePane,
  writeFileClipboard,
} from '@/renderer/state/store';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import type { CommandContext, CommandDefinition } from './registry';
import { addableArchive, extractableArchive } from '@/domain/operations/extract';
import { archiveLockedMessage } from '@/domain/operations/archives';
import type { LockedArchive } from './archives';
import { extractArchives } from './archives';
import { choosePreview } from '@/renderer/previews/registry';
import { isOfficeFormat } from '@/domain/previews/documents/layout';
import { networkSharingEnabled, sharedFolder } from '@/renderer/explorer/network-sharing-state';
import { withAgentDispatch } from '@/renderer/app/agent-dispatch';
import { pasteServerCopy, serverCopyOffered } from '@/renderer/remote/clipboard';
export { parentPath } from '@/domain/workspaces/planes';

/**
 * What selects the items an operation makes, once it ends, as Finder does. It is asked for before
 * the operation starts: a selection the person changes meanwhile, or another folder, stays as is.
 */
function selectionOfMade(context: CommandContext): (jobID: string, directory: string) => void {
  const origin =
    context.paneID && context.folder
      ? browseSession(context.paneID, context.folder.path)
      : undefined;
  const selection = origin?.selection;
  const cursor = origin?.cursor;
  const unchanged = () => {
    const space = getState().saved.workspaces.find((space) => space.id === context.workspaceID);
    const pane = space?.panes.find((pane) => pane.id === context.paneID);
    if (!origin || pane?.type !== 'folder' || pane.path !== context.folder?.path) return false;
    return (
      browseSession(pane.id, pane.path) === origin &&
      origin.selection === selection &&
      origin.cursor === cursor &&
      (!showsColumns(pane) || origin.columnDirectory === context.directory)
    );
  };
  return (jobID, directory) => {
    if (!origin) return;
    // A queued job must not hold the command open or replace a later selection.
    void settledJob(jobID)
      .then(async (job) => {
        if (job.status !== 'completed' || !unchanged()) return;
        const outputs = new Set(job.completed.map((item) => item.destination));
        const made = (await reloadFolder(directory)).filter((entry) => outputs.has(entry.path));
        const [first] = made;
        if (!first || !unchanged()) return;
        for (const entry of made) origin.cache.set(entry.path, entry);
        updateBrowseSession(context.paneID!, origin.path, {
          selection: made.map((entry) => entry.path),
          anchor: first.path,
          cursor: first.path,
          ...(context.folder && showsColumns(context.folder) ? { columnScope: directory } : {}),
        });
      })
      .catch(report);
  };
}

/** The folder above, with the one it came from selected unless that folder has a selection. */
function goToParent(paneID: string, folder: string): void {
  const parent = parentPath(folder);
  navigate(paneID, parent);
  if (hasRemoteLocationScheme(folder) || browseSession(paneID, parent).selection.length) return;
  void window.viewer
    .stat(folder)
    .then((entry) => {
      const shown = activeWorkspace().panes.find((pane) => pane.id === paneID);
      if (shown?.type !== 'folder' || shown.path !== parent) return;
      const session = browseSession(paneID, parent);
      if (session.selection.length) return;
      session.cache.set(entry.path, entry);
      updateBrowseSession(paneID, parent, {
        selection: [entry.path],
        anchor: entry.path,
        cursor: entry.path,
      });
    })
    // the folder is gone or closed to Viewer: its parent shows with nothing selected
    .catch(() => {});
}

export interface FolderActions {
  open(entries: readonly FileEntry[], linked: boolean, another?: boolean): void;
  /** Browses into an application or other bundle, where the plane can (Show Package Contents). */
  contents?(entry: FileEntry): void;
  /** Opens a text file editing, in a plane linked to its folder. */
  edit?(entry: FileEntry): void;
  dialog(kind: 'rename' | 'mkdir' | 'mkfile' | 'group' | 'go-to', context: CommandContext): void;
  trash(context: CommandContext): void | Promise<void>;
  info(context: CommandContext): void;
  networkSharing?(context: CommandContext): Promise<void>;
  /** Opens New Disk Image from Folder for the one selected folder. */
  diskImage?(context: CommandContext): void;
  /** Opens Compress As, for a name, a format and a password. */
  compressAs?(context: CommandContext): void;
  /** Asks for the passwords of archives Extract Here could not open. */
  unlock?(archives: LockedArchive[]): void;
  /** Opens the dialog that makes a QR code file in the folder shown. */
  qrCode?(context: CommandContext): void;
  openWith(context: CommandContext): void;
  destination(kind: 'copy' | 'move', context: CommandContext): void;
  search(context: CommandContext): void;
  path(context: CommandContext): void;
  refresh(context: CommandContext): void;
  selectAll(): void;
  invertSelection(): void;
}
/** The one archive of a selection with other items beside it: they can be added to it. */
function archiveToFill(selection: readonly FileEntry[]): FileEntry | undefined {
  const archives = selection.filter((entry) => !entry.directory && addableArchive(entry.name));
  return archives.length === 1 && selection.length > 1 ? archives[0] : undefined;
}
/** The most items one color changes at a time: each is read and saved on its own. */
const colorTagLimit = 500;

/**
 * Adds a Finder tag to the selected items, or removes it when every one of them carries it. Each
 * item's tags are read first and saved with the revision read, so a change made in Finder meanwhile
 * is refused, not replaced.
 */
async function toggleColorTag(selection: readonly FileEntry[], tag: FileTag): Promise<void> {
  if (selection.length > colorTagLimit)
    throw new Error(tr('Select {colorTagLimit} items or fewer to tag at once.', { colorTagLimit }));
  const present = !allTagged(selection, tag);
  for (const entry of selection) {
    const information = await window.viewer.fileInformation(entry.path);
    if (!information.canEdit)
      throw new Error(tr('The tags of “{name}” can’t be changed here.', { name: entry.name }));
    const tags = tagsWith(information.tags, tag, present);
    // already as asked, such as an item tagged in Finder since the folder was listed
    if (!informationChanges(information, { tags }).tags) continue;
    await window.viewer.fileInformationUpdate(entry.path, information.revision, { tags });
  }
}

/** Each view's command, whole: a translated one is not the view's name with a word around it. */
const viewCommandLabels = {
  list: 'List View',
  grid: 'Grid View',
  columns: 'Columns View',
  gallery: 'Gallery View',
  map: 'Map View',
} as const;

export function folderCommands(actions: FolderActions): CommandDefinition[] {
  const folder = (context: CommandContext) =>
    !!context.folder && ['window', 'folder', 'files'].includes(context.scope);
  const selected = (context: CommandContext) =>
    ['window', 'files', 'folder'].includes(context.scope) && context.selection.length > 0;
  const paths = (context: CommandContext) => context.selection.map((entry) => entry.path);
  const images = (context: CommandContext) =>
    selected(context) && context.selection.every(convertibleImage);
  const commands: CommandDefinition[] = [
    {
      id: 'invert-selection',
      label: 'Invert Selection',
      group: 'Files',
      icon: 'check',
      aliases: ['invert', 'reverse selection', 'unselected'],
      when: (context) => !!context.paneID && ['window', 'folder', 'files'].includes(context.scope),
      run: actions.invertSelection,
    },
    {
      id: 'tags',
      label: 'Tags and Comments…',
      group: 'Files',
      icon: 'tag',
      aliases: ['tags', 'labels', 'color', 'comments'],
      when: (context) => selected(context) && getState().bootstrap.platform === 'darwin',
      run: actions.info,
    },
    ...colorTags.map((tag): CommandDefinition => ({
      id: colorTagID(tag),
      label: (context) =>
        allTagged(context.selection, tag)
          ? tr('Remove {name} Tag', { name: tr(tag.name) })
          : tr('Add {name} Tag', { name: tr(tag.name) }),
      group: 'Files',
      icon: 'tag',
      aliases: ['tag', 'label', 'color', tag.name.toLowerCase()],
      swatch: { color: tag.color, on: (context) => allTagged(context.selection, tag) },
      // a color is the person's own choice for these items, as Tags and Comments is
      humanOnly: true,
      remember: false,
      when: (context) => selected(context) && getState().bootstrap.platform === 'darwin',
      run: (context) => toggleColorTag(context.selection, tag),
    })),
    {
      id: 'make-alias',
      label: 'Make Alias',
      group: 'Files',
      icon: 'alias',
      aliases: ['alias', 'shortcut', 'link'],
      when: (context) => selected(context) && getState().bootstrap.platform === 'darwin',
      run: (context) =>
        window.viewer.operate({ kind: 'alias', sources: paths(context) }).then(() => {}),
    },
    {
      id: 'native-quick-look',
      label: 'Quick Look in macOS',
      group: 'Files',
      icon: 'eye',
      aliases: ['quick look', 'native preview', 'office preview'],
      when: (context) =>
        selected(context) &&
        context.selection.length <= 100 &&
        getState().bootstrap.platform === 'darwin',
      run: (context) => window.viewer.nativeFilePanel('preview', paths(context)),
    },
    {
      id: 'network-sharing',
      label: (context) =>
        sharedFolder(context.selection[0]?.path ?? '')
          ? tr('Network Sharing…')
          : tr('Share on the Network…'),
      group: 'Files',
      icon: 'network',
      aliases: ['smb', 'windows file sharing', 'stop sharing folder'],
      humanOnly: true,
      when: (context) =>
        networkSharingEnabled() &&
        !!actions.networkSharing &&
        selected(context) &&
        context.selection.length === 1 &&
        context.selection[0]!.directory,
      run: (context) => actions.networkSharing?.(context),
    },
    {
      id: 'share',
      label: 'Share…',
      group: 'Files',
      icon: 'share',
      aliases: ['share', 'airdrop', 'send'],
      when: (context) =>
        selected(context) &&
        context.selection.length <= 100 &&
        getState().bootstrap.platform === 'darwin',
      run: (context) => window.viewer.nativeFilePanel('share', paths(context)),
    },
    {
      id: 'show-package-contents',
      label: 'Show Package Contents',
      group: 'Files',
      icon: 'folder',
      aliases: ['package', 'bundle', 'application contents', 'view contents', 'inside'],
      when: (context) =>
        selected(context) &&
        context.selection.length === 1 &&
        !!context.selection[0]?.directory &&
        context.selection[0].name.includes('.') &&
        getState().bootstrap.platform === 'darwin',
      run: async (context) => {
        const [entry] = context.selection;
        if (!entry) return;
        const info = await window.viewer.fileInformation(entry.path);
        if (!info.package) throw new Error(tr('This folder is not a macOS package.'));
        // Open starts an application now (nativeOpening): browse into it, or show it in a plane
        if (actions.contents) actions.contents(entry);
        else actions.open([entry], true);
      },
    },
    {
      id: 'compress',
      label: 'Compress to ZIP',
      group: 'Files',
      icon: 'archive',
      aliases: ['zip', 'archive', 'compress'],
      when: selected,
      run: async (context) => {
        await window.viewer.operate({
          kind: 'compress',
          sources: paths(context),
          // search results have no folder of their own: beside the first of them
          destination: context.directory ?? context.selection[0]?.parent,
          name:
            context.selection.length === 1 && context.selection[0]
              ? context.selection[0].name + '.zip'
              : tr('Archive.zip'),
        });
      },
    },
    {
      id: 'compress-as',
      label: 'Compress As…',
      group: 'Files',
      icon: 'archive',
      aliases: ['7z', '7zip', 'tar', 'archive with password', 'encrypt', 'password'],
      humanOnly: true,
      // the Mac App Store build makes ZIP archives only
      when: (context) =>
        selected(context) &&
        !!actions.compressAs &&
        getState().bootstrap.platform === 'darwin' &&
        !getState().settings.appStore,
      run: (context) => actions.compressAs?.(context),
    },
    {
      id: 'add-to-archive',
      label: 'Add to Selected Archive',
      group: 'Files',
      icon: 'archive',
      aliases: ['add files to zip', 'put in archive', 'update archive', 'zip', '7z'],
      // the archive as it was goes to the Trash, which only a person decides
      humanOnly: true,
      when: (context) =>
        selected(context) &&
        !!archiveToFill(context.selection) &&
        getState().bootstrap.platform === 'darwin' &&
        !getState().settings.appStore,
      run: async (context) => {
        const archive = archiveToFill(context.selection)!;
        await window.viewer.operate({
          kind: 'archive-add',
          sources: paths(context).filter((file) => file !== archive.path),
          destination: archive.parent,
          name: archive.name,
        });
      },
    },
    {
      id: 'new-disk-image',
      label: 'New Disk Image from Folder…',
      group: 'Files',
      icon: 'disk',
      aliases: ['dmg', 'disk image', 'image from folder', 'hdiutil'],
      // one folder, on a Mac, in the direct build: the Mac App Store build makes no images
      when: (context) =>
        selected(context) &&
        context.selection.length === 1 &&
        !!context.selection[0]?.directory &&
        !!actions.diskImage &&
        getState().bootstrap.platform === 'darwin' &&
        !getState().settings.appStore,
      run: (context) => actions.diskImage?.(context),
    },
    ...(
      [
        ['rotate-left', 'rotate-copy-left', 'Rotated Copy, Left', ['rotate left', 'turn left']],
        [
          'rotate-right',
          'rotate-copy-right',
          'Rotated Copy, Right',
          ['rotate right', 'turn right'],
        ],
        ['jpeg', 'convert-jpeg', 'Convert Copy to JPEG', ['jpg', 'jpeg', 'convert image']],
        ['png', 'convert-png', 'Convert Copy to PNG', ['png', 'convert image']],
      ] as const
    ).map(([conversion, id, label, aliases]) => ({
      id,
      label,
      group: 'Quick actions',
      icon: 'image' as const,
      aliases: [...aliases],
      // A selection already in the format is not offered it; in a mixed one, such an image gets a
      // copy beside it. A rotated copy is made as Save Rotated Copy makes one.
      when: (context: CommandContext) =>
        images(context) &&
        !context.selection.every((entry) => inConversionFormat(entry, conversion)),
      run: async (context: CommandContext) => {
        await window.viewer.operate({ kind: 'convert', conversion, sources: paths(context) });
      },
    })),
    {
      id: 'save-pdf-copy',
      label: 'Save PDF Copy',
      group: 'Quick actions',
      icon: 'pdf',
      aliases: ['pdf', 'export pdf', 'convert to pdf'],
      when: (context) =>
        selected(context) &&
        context.selection.every((entry) => !entry.directory && isOfficeFormat(entry.extension)),
      run: async (context) => {
        await window.viewer.operate({
          kind: 'convert',
          conversion: 'office-pdf',
          sources: paths(context),
        });
      },
    },
    {
      id: 'images-to-pdf',
      label: 'Create PDF from Images',
      group: 'Quick actions',
      icon: 'pdf',
      aliases: ['pdf', 'combine images', 'make pdf'],
      when: (context) => images(context) && !!context.directory,
      run: async (context) => {
        const first = (context.selection[0]?.name ?? tr('Images')).replace(/\.[^.]+$/, '');
        await window.viewer.operate({
          kind: 'convert',
          conversion: 'pdf',
          sources: paths(context),
          destination: context.directory,
          name: (context.selection.length === 1 ? first : first + ' and others') + '.pdf',
        });
      },
    },
    {
      id: 'edit-selected',
      label: 'Edit Text',
      group: 'Files',
      icon: 'pencil',
      aliases: ['edit', 'modify', 'open in editor'],
      when: (context) =>
        !!actions.edit &&
        context.selection.length === 1 &&
        !context.selection[0]!.directory &&
        choosePreview(context.selection[0]!).editing === 'text',
      run: (context) => actions.edit?.(context.selection[0]!),
    },
    {
      id: 'extract',
      label: 'Extract Here',
      group: 'Files',
      icon: 'archive',
      aliases: ['unzip', 'untar', 'extract', 'extract archive', 'decompress'],
      when: (context) =>
        selected(context) &&
        context.selection.every(
          (entry) =>
            !entry.directory &&
            extractableArchive(entry.name, getState().bootstrap.platform === 'darwin'),
        ),
      run: async (context) => {
        const locked = await withAgentDispatch(context.agentDispatchID, () =>
          extractArchives(context.selection, context.directory),
        );
        if (!locked.length) return;
        if (context.agentDispatchID || !actions.unlock) throw new Error(archiveLockedMessage);
        actions.unlock(locked);
      },
    },
    {
      id: 'open-default',
      label: 'Open in Default App',
      group: 'Files',
      icon: 'external',
      aliases: ['default', 'external', 'od'],
      when: selected,
      run: async (context) => {
        for (const path of paths(context))
          await withAgentDispatch(context.agentDispatchID, () => openInApp(path));
      },
    },
    {
      id: 'open-with',
      label: 'Open With…',
      group: 'Files',
      icon: 'external',
      aliases: ['ow', 'application'],
      when: selected,
      run: actions.openWith,
    },
    {
      id: 'download-now',
      label: 'Download Now',
      group: 'Files',
      icon: 'cloud',
      aliases: ['icloud', 'dropbox', 'fetch', 'offline', 'keep on this mac'],
      humanOnly: true,
      when: (context) =>
        selected(context) && context.selection.some((entry) => entry.notDownloaded),
      run: (context) => downloadItems(context.selection),
    },
    {
      id: 'calculate-size',
      label: 'Calculate Size',
      group: 'Files',
      icon: 'disk',
      aliases: ['size', 'cs', 'folder size'],
      when: (context) => selected(context) && context.selection.some((file) => file.directory),
      run: (context) => calculateSize(context.selection),
    },
    {
      id: 'open-selection',
      label: 'Open',
      group: 'Files',
      icon: 'folder',
      aliases: ['op'],
      shortcut: '⌘O',
      primary: true,
      when: selected,
      run: (context) => actions.open(context.selection, false),
    },
    {
      id: 'linked',
      label: 'Open Linked Plane',
      group: 'Files',
      icon: 'link',
      aliases: ['ol', 'linked'],
      primary: true,
      when: selected,
      run: (context) => actions.open(context.selection, true),
    },
    {
      id: 'quick-preview',
      label: 'Quick Preview',
      group: 'Files',
      icon: 'eye',
      aliases: ['qp', 'preview'],
      shortcut: tr('Space{key}', { key: '' }),
      primary: true,
      when: selected,
      run: (context) => previewSelection(context.selection, context),
    },
    {
      id: 'preview-together',
      label: 'Preview Together',
      group: 'Files',
      icon: 'side-by-side',
      aliases: ['compare side by side', 'view together'],
      when: (context) =>
        selected(context) &&
        context.selection.length >= 2 &&
        context.selection.length <= 4 &&
        context.selection.every((file) => file.kind === 'file'),
      run: (context) =>
        quickPreview(
          context.selection.map((file) => file.path),
          context,
          true,
        ),
    },
    {
      id: 'another-plane',
      label: 'Open in Another Plane',
      group: 'Files',
      icon: 'planes',
      detail: tr('New files plane'),
      aliases: ['another', 'copy plane', 'root plane', 'independent plane'],
      when: selected,
      run: (context) => actions.open(context.selection, true, true),
    },
    {
      id: 'rename',
      unavailable: tr('Select exactly one file or folder.'),
      label: 'Rename…',
      group: 'Files',
      icon: 'rename',
      aliases: ['rn'],
      shortcut: '↵',
      primary: true,
      when: (context) => selected(context) && context.selection.length === 1,
      run: (context) => actions.dialog('rename', context),
    },
    {
      id: 'info',
      label: 'Get Info…',
      group: 'Files',
      icon: 'info',
      aliases: ['gi', 'properties'],
      shortcut: '⌘I',
      when: selected,
      run: actions.info,
    },
    ...([true, false] as const).map((locked): CommandDefinition => ({
      id: locked ? 'lock' : 'unlock',
      label: () => (locked ? tr('Lock') : tr('Unlock')),
      group: 'Files',
      icon: locked ? 'lock' : 'unlock',
      aliases: locked
        ? ['protect', 'locked', 'read only', 'immutable']
        : ['unprotect', 'locked', 'editable'],
      humanOnly: true,
      when: (context) => selected(context) && getState().bootstrap.platform === 'darwin',
      run: (context) => lockItems(context.selection, locked),
    })),
    {
      id: 'copy-sha256',
      label: 'Copy SHA-256',
      group: 'Files',
      icon: 'copy',
      aliases: ['checksum', 'hash', 'sha256', 'shasum', 'digest', 'verify download'],
      humanOnly: true,
      when: (context) =>
        selected(context) && context.selection.every((entry) => entry.kind === 'file'),
      run: (context) => copyChecksums(context.selection),
    },
    {
      id: 'copy',
      label: 'Copy',
      group: 'Files',
      icon: 'copy',
      aliases: ['cp'],
      shortcut: '⌘C',
      when: selected,
      run: (context) => writeFileClipboard(paths(context), false),
    },
    copyPathCommand,
    {
      id: 'cut',
      label: 'Cut',
      group: 'Files',
      icon: 'move',
      aliases: ['ct'],
      shortcut: '⌘X',
      when: selected,
      run: (context) => writeFileClipboard(paths(context), true),
    },
    {
      id: 'paste',
      label: 'Paste Here',
      group: 'Files',
      icon: 'copy',
      aliases: ['ps'],
      shortcut: '⌘V',
      when: (context) =>
        folder(context) &&
        (!!(context.clipboard?.paths.length || context.clipboard?.image) ||
          serverCopyOffered(context)),
      run: async (context) => {
        const select = selectionOfMade(context);
        // an item copied on a server is downloaded: it is what the person copied last
        if (await pasteServerCopy(context, context.directory!, false)) return;
        const pasted = await pasteClipboard(context.directory!);
        if (pasted?.image) select(pasted.id, context.directory!);
      },
    },
    {
      id: 'paste-move',
      label: 'Move Copied Items Here',
      group: 'Files',
      icon: 'move',
      shortcut: '⌥⌘V',
      when: (context) =>
        folder(context) && (!!context.clipboard?.paths.length || serverCopyOffered(context)),
      run: async (context) => {
        if (context.directory && (await pasteServerCopy(context, context.directory, true))) return;
        await refreshClipboard();
        const clipboard = getState().clipboard;
        if (clipboard?.paths.length)
          await withAgentDispatch(context.agentDispatchID, () =>
            window.viewer.operate({
              kind: 'move',
              sources: clipboard.paths,
              destination: context.directory,
            }),
          );
      },
    },
    {
      id: 'copy-to',
      label: 'Copy To…',
      group: 'Files',
      icon: 'copy',
      aliases: ['cpto'],
      when: selected,
      run: (context) => actions.destination('copy', context),
    },
    {
      id: 'move-to',
      label: 'Move To…',
      group: 'Files',
      icon: 'move',
      aliases: ['mv'],
      when: selected,
      run: (context) => actions.destination('move', context),
    },
    {
      id: 'duplicate',
      label: 'Duplicate',
      group: 'Files',
      icon: 'copy',
      aliases: ['du'],
      shortcut: '⌘D',
      when: selected,
      run: async (context) => {
        const select = selectionOfMade(context);
        const [first] = context.selection;
        const job = await window.viewer.operate({ kind: 'duplicate', sources: paths(context) });
        if (first) select(job, parentPath(first.path));
      },
    },
    {
      id: 'new-folder',
      unavailable: tr('Open a files plane to create a folder inside it.'),
      label: 'New Folder…',
      group: 'Folder',
      icon: 'folder-plus',
      // its key is the keymap's (⇧⌘N), as every command's in it
      aliases: ['nf', 'mkdir'],
      primary: (context) => !context.selection.length,
      when: folder,
      run: (context) => actions.dialog('mkdir', context),
    },
    {
      id: 'new-file',
      label: 'New File…',
      group: 'Folder',
      icon: 'file',
      aliases: ['touch', 'create file', 'empty file'],
      when: folder,
      run: (context) => actions.dialog('mkfile', context),
    },
    {
      id: 'new-qr-code',
      label: 'New QR Code…',
      group: 'Folder',
      icon: 'qr',
      aliases: ['qr', 'qrcode', 'barcode', 'wifi code', 'make code', 'generate code'],
      // the code is read back by macOS before it is saved
      when: (context) =>
        folder(context) &&
        !!context.directory &&
        !!actions.qrCode &&
        getState().bootstrap.platform === 'darwin',
      run: (context) => actions.qrCode?.(context),
    },
    {
      id: 'new-folder-with-selection',
      label: 'New Folder with Selection…',
      group: 'Folder',
      icon: 'folder-plus',
      aliases: ['group', 'nfs', 'folder from selection'],
      when: (context) =>
        folder(context) &&
        context.selection.length > 0 &&
        context.selection.every((file) => file.parent === context.directory),
      run: (context) => actions.dialog('group', context),
    },
    {
      id: 'favorite',
      label: (context) =>
        getState().saved.favorites.some((item) => item.path === context.directory)
          ? tr('Remove Folder from Favorites')
          : tr('Add Folder to Favorites'),
      group: 'Folder',
      icon: 'star',
      aliases: ['fav', 'star'],
      when: folder,
      run: (context) => {
        const path = context.directory!;
        favorite(path, baseName(path));
      },
    },
    {
      id: 'hidden',
      label: (context) =>
        context.folder && folderPresentation(folderCommandPath(context)!, context.paneID).showHidden
          ? tr('Hide Hidden Files')
          : tr('Show Hidden Files'),
      group: 'Folder',
      icon: 'eye',
      aliases: ['hf'],
      shortcut: '⇧⌘.',
      when: folder,
      run: (context) => {
        const path = folderCommandPath(context)!;
        const { showHidden } = folderPresentation(path, context.paneID);
        updateFolderPresentation(path, { showHidden: !showHidden }, context.paneID);
      },
    },
    {
      id: 'refresh',
      label: 'Refresh',
      group: 'Folder',
      icon: 'refresh',
      aliases: ['rf'],
      when: folder,
      run: actions.refresh,
    },
    {
      id: 'trash',
      label: () =>
        getState().settings.settings.browsing.confirmTrash
          ? tr('Move to Trash…')
          : tr('Move to Trash'),
      group: 'Files',
      icon: 'trash',
      aliases: ['tr', 'delete', 'remove'],
      shortcut: '⌘⌫',
      when: selected,
      run: actions.trash,
    },
    {
      id: 'reveal',
      label: 'Reveal in Finder',
      group: 'Files',
      icon: 'external',
      aliases: ['rv'],
      when: (context) => selected(context) && context.selection.length === 1,
      run: async (context) => {
        const [entry] = context.selection;
        if (entry) await window.viewer.reveal(entry.path);
      },
    },
    {
      id: 'search',
      label: (context) =>
        context.searchOpen ? tr('Close Folder Search') : tr('Search This Folder…'),
      group: 'Navigation',
      icon: 'search',
      aliases: ['sf', 'filter'],
      when: folder,
      run: actions.search,
    },
    {
      id: 'path',
      label: 'Show Folder Path',
      group: 'Navigation',
      icon: 'folder',
      aliases: ['pa', 'breadcrumb'],
      when: folder,
      run: actions.path,
    },
    {
      id: 'go-to',
      label: 'Go to Folder…',
      group: 'Navigation',
      icon: 'folder',
      aliases: ['gf', 'goto'],
      shortcut: '⌘L',
      when: folder,
      run: (context) => actions.dialog('go-to', context),
    },
    {
      id: 'back',
      label: 'Back',
      group: 'Navigation',
      icon: 'left',
      when: (context) => folder(context) && context.folder!.historyIndex > 0,
      run: (context) => historyNavigate(context.paneID!, -1),
    },
    {
      id: 'forward',
      label: 'Forward',
      group: 'Navigation',
      icon: 'right',
      when: (context) =>
        folder(context) && context.folder!.historyIndex < context.folder!.history.length - 1,
      run: (context) => historyNavigate(context.paneID!, 1),
    },
    {
      id: 'parent',
      label: 'Parent Folder',
      group: 'Navigation',
      icon: 'up',
      shortcut: '⌘↑',
      when: (context) =>
        folder(context) && folderCommandPath(context)! !== parentPath(folderCommandPath(context)!),
      run: (context) => goToParent(context.paneID!, folderCommandPath(context)!),
    },
    {
      id: 'select-all',
      label: 'Select All Files',
      group: 'Files',
      icon: 'check',
      shortcut: '⌘A',
      when: folder,
      run: actions.selectAll,
    },
  ];
  for (const mode of ['list', 'grid', 'columns', 'gallery', 'map'] as const)
    commands.push({
      id: `view-${mode}`,
      label: viewCommandLabels[mode],
      group: 'View',
      icon: mode,
      // Finder's name for it
      ...(mode === 'grid' && { aliases: ['icons', 'as icons'] }),
      when: folder,
      run: (context) => {
        const path = folderCommandPath(context)!;
        if (path !== context.folder!.path) navigate(context.paneID!, path);
        updatePane(context.paneID!, { mode, sizes: undefined });
      },
    });
  commands.push({
    id: 'view-sizes',
    label: 'Sizes View',
    group: 'View',
    icon: 'sizes',
    aliases: ['disk usage', 'what takes the space', 'largest', 'free up space', 'storage'],
    when: folder,
    run: (context) => {
      const path = folderCommandPath(context)!;
      if (path !== context.folder!.path) navigate(context.paneID!, path);
      updatePane(context.paneID!, { sizes: true });
    },
  });
  return [...commands, ...columnCommands(), ...actionCommands()];
}
