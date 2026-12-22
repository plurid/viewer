import { shell } from 'electron';
import type { ApiHandlers } from './schemas';
import type { FileAccess } from '@/desktop/files/file-access';
import type { FileServices } from '@/desktop/files/file-services';
import type { Checksums } from '@/desktop/files/checksums';
import type { Downloads } from '@/desktop/files/downloads';
import type { FileInformationService } from '@/desktop/files/file-information';
import type { Watchers } from '@/desktop/files/watchers';
import type { RemoteFolders } from '@/desktop/remote/folders';
import type { RemoteFolderSizes } from '@/desktop/remote/folder-sizes';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import { remoteRoute } from './remote-handlers';
import type { RemoteRoutePorts } from './remote-handlers';
import { itemTagger } from '@/desktop/files/folder-tags';
import { entry, list } from '@/desktop/files/filesystem';
import { macFiles } from '@/desktop/native/macos-files';
import { linkAddress } from '@/domain/previews/data/shortcuts';
import { identifyBytes } from '@/domain/files/signatures';
import { readHead } from '@/desktop/models/file-guess';
import path from 'node:path';

type FileHandlers = Pick<
  ApiHandlers,
  | 'list'
  | 'stat'
  | 'inspect'
  | 'fileInformation'
  | 'fileInformationUpdate'
  | 'reveal'
  | 'openExternal'
  | 'openAddress'
  | 'checksum'
  | 'checksumCancel'
  | 'download'
  | 'downloadCancel'
  | 'fileIdentity'
  | 'nativeFilePanel'
  | 'folderSizeStart'
  | 'folderSizeGet'
  | 'folderSizeCancel'
  | 'diskUsage'
  | 'watch'
  | 'unwatch'
>;
interface FilePorts {
  fileAccess: Pick<FileAccess, 'require'>;
  files: Pick<FileServices, 'inspect' | 'sizeStart' | 'sizeGet' | 'sizeCancel' | 'diskUsage'>;
  information: Pick<FileInformationService, 'get' | 'update'>;
  checksums: Pick<Checksums, 'sha256' | 'cancel'>;
  downloads: Pick<Downloads, 'download' | 'cancel'>;
  watchers: Pick<Watchers, 'add' | 'remove'> & { ownerGeneration?(owner: number): number };
  ownerAlive?(owner: number): boolean;
  /** Server folders, in a build that has them: listing, one item, and the polled watch. */
  remote?: RemoteRoutePorts<Pick<RemoteFolders, 'list' | 'entry' | 'watch' | 'unwatch'>>;
  /** What folders on a server hold, added up for the person only. */
  remoteSizes?: RemoteRoutePorts<Pick<RemoteFolderSizes, 'owns' | 'start' | 'get' | 'cancel'>>;
}

/** Every path a window names is checked against the granted folders before it is used. */
export function createFileHandlers(ports: FilePorts): FileHandlers {
  return {
    list: async ([folder], owner) => {
      if (hasRemoteLocationScheme(folder)) {
        return remoteRoute(ports.remote, owner, (folders) => folders.list(folder));
      }
      await ports.fileAccess.require([folder]);
      return list(folder);
    },
    stat: async ([file, tagged], owner) => {
      if (hasRemoteLocationScheme(file)) {
        return remoteRoute(ports.remote, owner, (folders) => folders.entry(file));
      }
      await ports.fileAccess.require([file]);
      const item = await entry(file);
      if (tagged) await itemTagger()(item);
      return item;
    },
    inspect: ([file, content, ocr]) => ports.files.inspect(file, content, ocr),
    fileInformation: ([file]) => ports.information.get(file),
    fileInformationUpdate: ([file, revision, patch]) =>
      ports.information.update(file, revision, patch),
    checksum: ([file, requestID], owner) => ports.checksums.sha256(owner, requestID, file),
    checksumCancel: async ([requestID], owner) => ports.checksums.cancel(owner, requestID),
    download: ([paths, requestID], owner) => ports.downloads.download(owner, requestID, paths),
    downloadCancel: async ([requestID], owner) => ports.downloads.cancel(owner, requestID),
    reveal: async ([file]) => {
      await ports.fileAccess.require([file]);
      shell.showItemInFolder(file);
    },
    openExternal: async ([file]) => {
      await ports.fileAccess.require([file]);
      const error = await shell.openPath(file);
      if (error) throw new Error(error);
    },
    // a shortcut's address, checked here: only web and email addresses reach another app
    openAddress: async ([address]) => {
      await shell.openExternal(linkAddress(address));
    },
    // what the first bytes are, by signature only; text reads as no identity
    fileIdentity: async ([file]) => {
      const { head } = await readHead(file, (files) => ports.fileAccess.require(files), 4096);
      return identifyBytes(head, path.basename(file)) ?? null;
    },
    nativeFilePanel: async ([kind, files]) => {
      await ports.fileAccess.require(files);
      macFiles().filePanel(kind, files);
    },
    folderSizeStart: async ([paths], owner) => {
      const remote = paths.filter(hasRemoteLocationScheme);
      if (!remote.length) return ports.files.sizeStart(paths);
      if (remote.length < paths.length)
        throw new Error('Calculate the size on this Mac and on a server one at a time.');
      return remoteRoute(ports.remoteSizes, owner, (sizes) => sizes.start(owner, paths));
    },
    folderSizeGet: async ([id], owner) =>
      ports.remoteSizes?.service?.owns(owner, id)
        ? remoteRoute(ports.remoteSizes, owner, (sizes) => sizes.get(owner, id))
        : ports.files.sizeGet(id),
    folderSizeCancel: async ([id], owner) => {
      // a window may always stop its own
      if (ports.remoteSizes?.service?.owns(owner, id)) ports.remoteSizes.service.cancel(owner, id);
      else await ports.files.sizeCancel(id);
    },
    diskUsage: ([action, folder]) => ports.files.diskUsage(action, folder),
    watch: async ([folder, subscriber], owner) => {
      const generation = ports.watchers.ownerGeneration?.(owner);
      const stale = () =>
        ports.ownerAlive?.(owner) === false ||
        ports.watchers.ownerGeneration?.(owner) !== generation;
      if (stale()) return;
      if (hasRemoteLocationScheme(folder)) {
        await remoteRoute(ports.remote, owner, (folders) => {
          folders.watch(folder, subscriber, owner);
          if (stale()) folders.unwatch(subscriber, owner);
        });
        return;
      }
      await ports.fileAccess.require([folder]);
      if (stale()) return;
      await ports.watchers.add(folder, subscriber, owner);
      if (stale()) {
        await ports.watchers.remove(subscriber, owner);
        return;
      }
      // access revoked while the watch attached: detach it again
      try {
        await ports.fileAccess.require([folder]);
      } catch (error) {
        await ports.watchers.remove(subscriber, owner);
        throw error;
      }
      if (stale()) await ports.watchers.remove(subscriber, owner);
    },
    unwatch: ([subscriber], owner) => {
      ports.remote?.service?.unwatch(subscriber, owner);
      return ports.watchers.remove(subscriber, owner);
    },
  };
}
