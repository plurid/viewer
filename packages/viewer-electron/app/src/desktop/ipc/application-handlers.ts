import { tr } from '@/domain/language/text';
import type { BrowserWindow } from 'electron';
import type { ApiHandlers } from './schemas';
import type { Applications } from '@/desktop/native/applications';
import type { AppIcons } from '@/desktop/native/app-icons';
import type { FileViewer } from '@/desktop/native/file-viewer';
import { entry } from '@/desktop/files/filesystem';
import { chooseRemembered, type DialogAccess } from '@/desktop/native/dialogs';

type ApplicationHandlers = Pick<
  ApiHandlers,
  | 'applications'
  | 'openWith'
  | 'alwaysOpenWith'
  | 'applicationIcon'
  | 'chooseApplication'
  | 'appIcon'
  | 'fileViewer'
>;
interface ApplicationPorts {
  applications: Pick<Applications, 'list' | 'open' | 'setDefault' | 'location' | 'register'>;
  icons: Pick<AppIcons, 'get'>;
  fileViewer: Pick<FileViewer, 'status' | 'set'>;
  fileAccess: DialogAccess;
  requireWindow(owner: number): BrowserWindow;
}

/** The applications that open a window's files, and the icons drawn for them and for bundles. */
export function createApplicationHandlers(ports: ApplicationPorts): ApplicationHandlers {
  return {
    fileViewer: async ([action]) =>
      action === 'status' ? ports.fileViewer.status() : ports.fileViewer.set(action === 'on'),
    applications: async ([paths]) => {
      await ports.fileAccess.require(paths);
      return ports.applications.list(paths);
    },
    openWith: async ([paths, id]) => {
      await ports.fileAccess.require(paths);
      return ports.applications.open(paths, id);
    },
    alwaysOpenWith: async ([paths, id]) => {
      await ports.fileAccess.require(paths);
      return ports.applications.setDefault(paths, id);
    },
    // the path comes from Launch Services' own listing, never from the renderer
    applicationIcon: async ([id]) => {
      const item = await entry(ports.applications.location(id));
      return ports.icons.get(item.path, 'small', item.modified);
    },
    chooseApplication: async (_args, owner) => {
      if (process.platform !== 'darwin')
        throw new Error("Viewer can't list apps on this system. Use Open in Default App instead.");
      const application = await chooseRemembered(
        ports.fileAccess,
        ports.requireWindow(owner),
        {
          title: tr('Choose Application'),
          defaultPath: '/Applications',
          properties: ['openFile'],
          filters: [{ name: tr('Applications'), extensions: ['app'] }],
        },
        // a bundle is a folder
        true,
      );
      if (!application) return null;
      await ports.fileAccess.require([application]);
      return ports.applications.register(application);
    },
    appIcon: async ([file, size]) => {
      await ports.fileAccess.require([file]);
      const item = await entry(file);
      if (!item.directory)
        throw new Error('Icons are offered for applications, other bundles and folders only.');
      const icon = await ports.icons.get(item.path, size, item.modified);
      await ports.fileAccess.require([file]);
      return icon;
    },
  };
}
