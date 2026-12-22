import type { FolderPane, ListColumn, SortKey, UIPreferences, ViewMode } from '@/domain/contracts';
import type { ApplicationSettings } from '@/domain/services';
import type { FileGrouping } from '@/domain/files/entries';

/** Shared folder appearance; selection/history/scroll belong to the explorer session. */
export interface FolderPresentation {
  mode: ViewMode;
  sort: SortKey;
  descending: boolean;
  showHidden: boolean;
  density: 'comfortable' | 'compact';
  foldersFirst: boolean;
  group: FileGrouping | 'lens';
  /** The lens grouping this folder when `group` is `lens`. */
  lens?: string;
  columnWidth: number;
  list: UIPreferences['list'] & { order?: ListColumn[] };
}
export type FolderOverride = Partial<Omit<FolderPresentation, 'list'>> & {
  list?: Partial<Omit<FolderPresentation['list'], 'visible' | 'widths'>> & {
    visible?: Partial<FolderPresentation['list']['visible']>;
    widths?: Partial<FolderPresentation['list']['widths']>;
  };
};
/**
 * What a server folder's plane keeps of its view beside its mode, its order and its hidden files,
 * in every folder it goes to there: folder settings name folders on this Mac only.
 */
export type PlaneFolderView = Pick<
  FolderOverride,
  'density' | 'foldersFirst' | 'group' | 'columnWidth' | 'list'
>;
export function resolveFolderPresentation(
  path: string,
  settings: ApplicationSettings,
  ui: UIPreferences,
): FolderPresentation {
  const defaults = settings.browsing;
  const override = settings.folders[path];
  return {
    mode: defaults.mode,
    sort: defaults.sort,
    descending: defaults.descending,
    showHidden: defaults.showHidden,
    density: defaults.density,
    foldersFirst: defaults.foldersFirst,
    group: defaults.group,
    columnWidth: defaults.columnWidth,
    ...override,
    list: {
      ...ui.list,
      ...override?.list,
      visible: { ...ui.list.visible, ...override?.list?.visible },
      widths: { ...ui.list.widths, ...override?.list?.widths },
    },
  };
}
/**
 * How a server folder's plane shows its items: as the settings say of folders, with what the plane
 * was given in their place. The Map, lenses and Git belong to folders on this Mac.
 */
export function planePresentation(
  pane: Pick<FolderPane, 'mode' | 'sort' | 'descending' | 'showHidden' | 'view'>,
  defaults: FolderPresentation,
): FolderPresentation {
  const { lens: _lens, ...shared } = defaults;
  const { list, group = defaults.group, ...view } = pane.view ?? {};
  return {
    ...shared,
    ...view,
    mode: pane.mode === 'map' ? 'list' : pane.mode,
    sort: pane.sort,
    descending: pane.descending,
    showHidden: pane.showHidden,
    group: group === 'lens' ? 'none' : group,
    list: {
      ...defaults.list,
      ...list,
      visible: { ...defaults.list.visible, ...list?.visible, git: false },
      widths: { ...defaults.list.widths, ...list?.widths },
    },
  };
}
/** Whether a files plane shows Columns, where the folder in use is a column's. */
export const showsColumns = (pane: Pick<FolderPane, 'mode' | 'sizes'>) =>
  pane.mode === 'columns' && !pane.sizes;
export function panePresentation(
  value: FolderPresentation,
): Pick<FolderPane, 'mode' | 'sort' | 'descending' | 'showHidden'> {
  return {
    mode: value.mode,
    sort: value.sort,
    descending: value.descending,
    showHidden: value.showHidden,
  };
}
export function browserColumnWidth(value: number): number {
  return Math.round(Math.min(1600, Math.max(160, value)));
}
