import { tr } from '@/domain/language/text';
// Folder view presentation resolved from settings, interface preferences and projects.
import { useMemo } from 'react';
import type { ApplicationSettings } from '@/domain/services';
import {
  panePresentation,
  planePresentation,
  type FolderOverride,
  type FolderPresentation,
} from '@/domain/preferences/folder-presentation';
import type { ViewerState } from './core';
import type { FolderPane } from '@/domain/contracts';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import {
  activeWorkspace,
  announce,
  changeWorkspace,
  getState,
  report,
  update,
  useViewer,
} from './core';
import { queuePreference, receiveSettings, schedulePreferences } from './preferences';
import { effectiveWindowSettings, effectiveWindowUI } from './effective-ui';
import { scopedPresentation } from './folder-presentation';
export { scopedPresentation } from './folder-presentation';

/** The plane whose own view a server folder has: folder settings name folders on this Mac only. */
function serverPlane(
  state: ViewerState,
  path: string,
  paneID: string | undefined,
): FolderPane | undefined {
  if (!paneID || !hasRemoteLocationScheme(path)) return undefined;
  const pane = activeWorkspace(state).panes.find((item) => item.id === paneID);
  return pane?.type === 'folder' && hasRemoteLocationScheme(pane.path) ? pane : undefined;
}
/** How a folder shows. A server's folder shows as the plane `paneID` it is in does. */
export function folderPresentation(path: string, paneID?: string): FolderPresentation {
  const shared = scopedPresentation(
    path,
    getState().settings.settings,
    getState().saved.ui,
    activeWorkspace(),
    {
      profileID: getState().saved.profile?.id,
      systemLook: getState().settings.systemLook ?? getState().settings.look,
    },
  );
  const pane = serverPlane(getState(), path, paneID);
  return pane ? planePresentation(pane, shared) : shared;
}
export function useFolderPresentation(path: string, paneID?: string): FolderPresentation {
  const browsing = useViewer((state) => effectiveWindowSettings(state).browsing);
  const override = useViewer((state) => effectiveWindowSettings(state).folders[path]);
  const list = useViewer((state) => effectiveWindowUI(state).list);
  const project = useViewer((state) => activeWorkspace(state).project?.folders[path]);
  const plane = useViewer((state) => serverPlane(state, path, paneID));
  // folderPresentation reads the store; the selections above are exactly its inputs.
  return useMemo(
    () => folderPresentation(path, paneID),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [path, paneID, browsing, override, list, project, plane],
  );
}
/** A server plane's own view with `patch` in it, or as the settings say of folders for `null`. */
function withPlaneView(pane: FolderPane, patch: FolderOverride | null): FolderPane {
  if (patch === null) {
    const { view: _view, ...rest } = pane;
    return { ...rest, ...panePresentation(folderPresentation(pane.path)) };
  }
  const { mode, sort, descending, showHidden, lens: _lens, ...view } = patch;
  return {
    ...pane,
    ...(mode === undefined ? {} : { mode }),
    ...(sort === undefined ? {} : { sort }),
    ...(descending === undefined ? {} : { descending }),
    ...(showHidden === undefined ? {} : { showHidden }),
    ...(Object.keys(view).length
      ? {
          view: {
            ...pane.view,
            ...view,
            ...(view.list ? { list: { ...pane.view?.list, ...view.list } } : {}),
          },
        }
      : {}),
  };
}
export function updateFolderPresentation(
  path: string,
  patch: FolderOverride | null,
  paneID?: string,
): void {
  if (hasRemoteLocationScheme(path)) {
    const plane = serverPlane(getState(), path, paneID);
    if (!plane) return;
    changeWorkspace((space) => ({
      ...space,
      panes: space.panes.map((pane) => (pane === plane ? withPlaneView(plane, patch) : pane)),
    }));
    return;
  }
  const project = activeWorkspace().project;
  if (project) {
    const folders = { ...project.folders };
    if (patch === null) delete folders[path];
    else
      folders[path] = {
        ...folders[path],
        ...patch,
        ...(patch.list ? { list: { ...folders[path]?.list, ...patch.list } } : {}),
      };
    changeWorkspace((space) => {
      const next = { ...space, project: { ...project, folders, dirty: true } };
      return {
        ...next,
        panes: space.panes.map((pane) =>
          pane.type === 'folder' && pane.path === path
            ? {
                ...pane,
                ...panePresentation(
                  scopedPresentation(
                    path,
                    getState().settings.settings,
                    getState().saved.ui,
                    next,
                    { profileID: getState().saved.profile?.id },
                  ),
                ),
              }
            : pane,
        ),
      };
    });
    return;
  }
  const folders = { ...getState().settings.settings.folders };
  if (patch === null) delete folders[path];
  else
    folders[path] = {
      ...folders[path],
      ...patch,
      ...(patch.list ? { list: { ...folders[path]?.list, ...patch.list } } : {}),
    };
  const settings = { ...getState().settings.settings, folders };
  const saved = {
    ...getState().saved,
    workspaces: getState().saved.workspaces.map((space) => ({
      ...space,
      panes: space.panes.map((pane) =>
        pane.type === 'folder' && pane.path === path
          ? {
              ...pane,
              ...panePresentation(
                scopedPresentation(path, settings, getState().saved.ui, space, {
                  profileID:
                    space.id === getState().saved.activeWorkspace
                      ? getState().saved.profile?.id
                      : undefined,
                }),
              ),
            }
          : pane,
      ),
    })),
  };
  update({ ...getState(), settings: { ...getState().settings, settings }, saved }, true);
  if (patch === null) queuePreference('@' + JSON.stringify(['settings', 'folders', path]), null);
  else
    for (const [key, value] of Object.entries(patch))
      queuePreference(
        '@' + JSON.stringify(['settings', 'folders', path, key]),
        key === 'list' ? folders[path]?.list : value,
      );
  schedulePreferences();
}
export function applyFolderAsDefaults(
  path: string,
  displayedMode?: FolderPresentation['mode'],
): void {
  const value = folderPresentation(path);
  const { list, sort, descending, showHidden, density, foldersFirst, group, columnWidth } = value;
  const mode = displayedMode ?? value.mode;
  const browsing = getState().settings.settings.browsing;
  void window.viewer
    .settingsPatch(
      [
        {
          path: 'settings.browsing',
          value: {
            ...browsing,
            // The Map and lens grouping belong to one folder: other folders keep their default.
            mode: mode === 'map' ? browsing.mode : mode,
            sort,
            descending,
            showHidden,
            density,
            foldersFirst,
            group: group === 'lens' ? browsing.group : group,
            columnWidth,
          } satisfies ApplicationSettings['browsing'],
        },
        { path: 'ui.list', value: list },
      ],
      getState().settings.revision,
    )
    .then((settings) => {
      receiveSettings(settings);
      announce(tr('Folders without a view of their own now open in this one.'));
    })
    .catch(report);
}
