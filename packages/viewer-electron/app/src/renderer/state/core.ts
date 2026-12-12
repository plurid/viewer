import type { FolderVisits } from '../../domain/files/folder-visits';
// The renderer state container: one immutable snapshot, change notification and saved-state patches.
import { useSyncExternalStore } from 'react';
import type { ClipboardContent } from '../../domain/files/clipboard';
import {
  CURRENT_STATE_VERSION,
  type Bootstrap,
  type FileEntry,
  type OperationJob,
  type SavedState,
  type UIPreferences,
  type Workspace,
} from '../../domain/contracts';
import type { SettingsSnapshot } from '../../domain/services';
import { errorMessage } from '../../domain/errors';
import { requestPersistence } from './persistence-request';

export interface FolderRecovery {
  id: string;
  expires: number;
  recents: string[];
  visits: FolderVisits;
}

export interface ViewerState {
  settings: SettingsSnapshot;
  saved: SavedState & { ui: UIPreferences };
  bootstrap: Bootstrap;
  jobs: OperationJob[];
  activePane: string;
  quickPreview: {
    paths: string[];
    together?: boolean;
    index: number;
    paneID?: string;
    workspaceID: string;
    /** The folders among `paths`, which have no preview of their own: once it follows the plane's
     * selection, Quick Preview names them. */
    folders?: readonly FileEntry[];
  } | null;
  notice: string | null;
  undoNotice?: () => Promise<void>;
  folderRecovery?: FolderRecovery;
  unavailableFolder?: string;
  /** Whether the notice is information or a problem: it shows and stays as such. */
  noticeKind?: 'info' | 'error';
  definitionNotice?: string;
  operationsOpen: boolean;
  operationsHistory: boolean;
  acknowledgedJobs: string[];
  clipboard: ClipboardContent | null;
  deletedWorkspace: { workspace: Workspace; index: number; replacement?: string } | null;
}
let current: ViewerState;
const listeners = new Set<() => void>();
export const uuid = () => crypto.randomUUID();
export function activeWorkspace(state = current): Workspace {
  return state.saved.workspaces.find((workspace) => workspace.id === state.saved.activeWorkspace)!;
}
export function emit(): void {
  for (const listener of listeners) listener();
}
export function update(next: ViewerState, persist = false): void {
  current = next;
  emit();
  if (persist) requestPersistence(true);
}
export const getState = () => current;
/** Replaces the state without notifying subscribers, for saves and high-frequency values. */
export function replaceState(next: ViewerState): void {
  current = next;
}
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useViewer<T>(selector: (state: ViewerState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(current));
}
export function report(error: unknown): void {
  update({
    ...current,
    notice: errorMessage(error),
    undoNotice: undefined,
    noticeKind: 'error',
    definitionNotice: undefined,
    unavailableFolder: undefined,
  });
}
/** A notice that is information, not an error. */
export function announce(message: string, undoNotice?: () => Promise<void>): void {
  update({
    ...current,
    notice: message,
    undoNotice,
    noticeKind: 'info',
    unavailableFolder: undefined,
    definitionNotice: undefined,
  });
}
export function dismissNotice(): void {
  update({
    ...current,
    notice: null,
    undoNotice: undefined,
    unavailableFolder: undefined,
    definitionNotice: undefined,
  });
}
export function savePatch(patch: Partial<SavedState>): void {
  update(
    {
      ...current,
      saved: {
        ...current.saved,
        ...patch,
        version: CURRENT_STATE_VERSION,
        ui: patch.ui ?? current.saved.ui,
      },
    },
    true,
  );
}
export function changeWorkspace(transform: (space: Workspace) => Workspace): void {
  savePatch({
    workspaces: current.saved.workspaces.map((space) =>
      space.id === current.saved.activeWorkspace
        ? (() => {
            const next = transform(space);
            return next.project && next !== space
              ? { ...next, project: { ...next.project, dirty: true } }
              : next;
          })()
        : space,
    ),
  });
}
