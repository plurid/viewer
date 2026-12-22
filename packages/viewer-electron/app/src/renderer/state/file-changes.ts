import { remapKnownFolders } from '@/renderer/explorer/folder-availability';
// Path changes from file operations applied to saved state, sessions and preferences.
import { remapSessions } from '@/renderer/workspace/sessions';
import { pathMapper, type FileChange } from '@/domain/files/changes';
import { getState, replaceState, update } from './core';
import { remapPendingPreferences } from './preferences';
import type { FileEntry } from '@/domain/contracts';
import { baseName, parentPath } from '@/domain/workspaces/planes';
import type { DiffSource } from '@/domain/comparison/diff';
import { requestRefresh } from './refresh';
import { remapFolderVisits } from '@/domain/files/folder-visits';
import { folderVisitSync } from './folder-visits';

export function receiveFileChanges(changes: FileChange[], historyRevision?: number): void {
  folderVisitSync.remap(changes, historyRevision);
  remapKnownFolders(changes);
  const map = pathMapper(changes);
  const mapSource = (source: DiffSource): DiffSource => {
    if (source.kind === 'file') {
      const path = map(source.path);
      return path === source.path ? source : { ...source, path };
    }
    if (source.kind === 'git') {
      const repository = map(source.repository);
      return repository === source.repository ? source : { ...source, repository };
    }
    return source;
  };
  const mapEntry = (entry: FileEntry): FileEntry => {
    const path = map(entry.path);
    return path === entry.path
      ? entry
      : { ...entry, path, name: baseName(path), parent: parentPath(path) };
  };
  const saved = getState().saved;
  const quick = getState().quickPreview;
  const recovery = getState().folderRecovery;
  update(
    {
      ...getState(),
      folderRecovery: recovery && {
        ...recovery,
        recents: recovery.recents.map(map),
        visits: remapFolderVisits(recovery.visits, changes),
      },
      saved: {
        ...saved,
        workspaces: saved.workspaces.map((space) => ({
          ...space,
          collections: space.collections?.map((collection) => ({
            ...collection,
            sources: collection.sources.map(map),
          })),
          basket: space.basket?.map((item) => ({
            ...item,
            path: map(item.path),
            ...(item.evidence
              ? { evidence: { ...item.evidence, path: map(item.evidence.path) } }
              : {}),
          })),
          panes: space.panes.map((pane) =>
            pane.type === 'folder'
              ? { ...pane, path: map(pane.path), history: pane.history.map(map) }
              : pane.type === 'diff'
                ? {
                    ...pane,
                    path: map(pane.path),
                    left: mapSource(pane.left),
                    right: mapSource(pane.right),
                  }
                : { ...pane, path: map(pane.path) },
          ),
          // A project's folder views follow their folders, as its planes do.
          ...(space.project
            ? {
                project: {
                  ...space.project,
                  folders: Object.fromEntries(
                    Object.entries(space.project.folders).map(([path, view]) => [map(path), view]),
                  ),
                },
              }
            : {}),
        })),
        favorites: saved.favorites.map((item) => ({ ...item, path: map(item.path) })),
        recents: saved.recents.map(map),
        recentFiles: saved.recentFiles?.map(map),
        visits: saved.visits && remapFolderVisits(saved.visits, changes),
        ui: {
          ...saved.ui,
          sidebar: {
            ...saved.ui.sidebar,
            locations: saved.ui.sidebar.locations.map(map),
            hidden: saved.ui.sidebar.hidden.map(map),
            labels: Object.fromEntries(
              Object.entries(saved.ui.sidebar.labels).map(([path, label]) => [map(path), label]),
            ),
          },
        },
      },
      quickPreview: quick
        ? {
            ...quick,
            paths: quick.paths.map(map),
            ...(quick.folders ? { folders: quick.folders.map(mapEntry) } : {}),
          }
        : null,
    },
    true,
  );
  // Desktop already persists folder remaps into config.jsonc; keep local state and any
  // queued edits aligned without racing desktop with redundant preference patches.
  const folders = Object.fromEntries(
    Object.entries(getState().settings.settings.folders).map(([path, value]) => [map(path), value]),
  );
  const sidebar = getState().saved.ui.sidebar;
  const foldersChanged =
    JSON.stringify(folders) !== JSON.stringify(getState().settings.settings.folders);
  const sidebarChanged = JSON.stringify(sidebar) !== JSON.stringify(getState().settings.ui.sidebar);
  if (foldersChanged || sidebarChanged) {
    replaceState({
      ...getState(),
      settings: {
        ...getState().settings,
        ...(sidebarChanged ? { ui: { ...getState().settings.ui, sidebar } } : {}),
        ...(foldersChanged ? { settings: { ...getState().settings.settings, folders } } : {}),
      },
    });
  }
  remapPendingPreferences(map);
  remapSessions(changes);
  requestRefresh(changes.flatMap((change) => [change.source, change.destination]));
}
