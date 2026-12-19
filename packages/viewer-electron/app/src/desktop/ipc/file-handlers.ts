import { shell } from 'electron';
import type { ApiHandlers } from './schemas';
import type { FileAccess } from '../files/file-access';
import type { FileServices } from '../files/file-services';
import type { FileInformationService } from '../files/file-information';
import type { Watchers } from '../files/watchers';
import type { RemoteFolders } from '../remote/folders';
import { hasRemoteLocationScheme } from '../../domain/remote/location';
import { remoteRoute } from './remote-handlers';
import type { RemoteRoutePorts } from './remote-handlers';
import { entry, list } from '../files/filesystem';
import { macFiles } from '../native/macos-files';
import { linkAddress } from '../../domain/previews/data/shortcuts';
import { identifyBytes } from '../../domain/files/signatures';
import { readHead } from '../models/file-guess';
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
  | 'fileIdentity'
  | 'nativeFilePanel'
  | 'folderSizeStart'
  | 'folderSizeGet'
  | 'folderSizeCancel'
  | 'watch'
  | 'unwatch'
>;
interface FilePorts {
  fileAccess: Pick<FileAccess, 'require'>;
  files: Pick<FileServices, 'inspect' | 'sizeStart' | 'sizeGet' | 'sizeCancel'>;
  information: Pick<FileInformationService, 'get' | 'update'>;
  watchers: Pick<Watchers, 'add' | 'remove'> & { ownerGeneration?(owner: number): number };
  ownerAlive?(owner: number): boolean;
  /** Server folders, in a build that has them: listing, one item, and the polled watch. */
  remote?: RemoteRoutePorts<Pick<RemoteFolders, 'list' | 'entry' | 'watch' | 'unwatch'>>;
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
    stat: async ([file], owner) => {
      if (hasRemoteLocationScheme(file)) {
        return remoteRoute(ports.remote, owner, (folders) => folders.entry(file));
      }
      await ports.fileAccess.require([file]);
      return entry(file);
    },
    inspect: ([file, content, ocr]) => ports.files.inspect(file, content, ocr),
    fileInformation: ([file]) => ports.information.get(file),
    fileInformationUpdate: ([file, revision, patch]) =>
      ports.information.update(file, revision, patch),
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
    folderSizeStart: ([paths]) => ports.files.sizeStart(paths),
    folderSizeGet: ([id]) => ports.files.sizeGet(id),
    folderSizeCancel: ([id]) => ports.files.sizeCancel(id),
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
