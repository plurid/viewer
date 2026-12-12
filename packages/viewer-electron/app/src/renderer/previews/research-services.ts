import { parentPath } from '../../domain/workspaces/planes';
import type { ResearchContext } from './research-files';

export const researchServices: ResearchContext['services'] = {
  zotero: (request) => window.viewer.zotero(request),
  async lookupMetadata(identifier, signal) {
    signal.throwIfAborted();
    const requestID = crypto.randomUUID();
    const cancel = () => void window.viewer.cancelMetadata(requestID).catch(() => {});
    signal.addEventListener('abort', cancel, { once: true });
    try {
      return await window.viewer.lookupMetadata(identifier, requestID);
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  },
  read: (id, limit) => window.viewer.read(id, limit),
  list: (folder) => window.viewer.list(folder),
  chooseFolder: (folder) => window.viewer.chooseFolder(folder),
  stat: (path) => window.viewer.stat(path),
  observeFolders: (folders, changed) =>
    window.viewer.onEvent((event) => {
      if (
        (event.type === 'folder-changed' && folders.has(event.path)) ||
        (event.type === 'file-access' && folders.has(parentPath(event.path)))
      )
        changed();
    }),
  resource: (file) => window.viewer.resource(file),
  release: (id) => window.viewer.release(id),
};
