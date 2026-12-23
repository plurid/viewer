import type { DesktopEvent, SavedState } from '@/domain/contracts';
import type { FolderVisitReply, FolderVisitSave } from '@/domain/files/folder-visit-changes';
import type { Chats } from '@/desktop/chat/service';
import type { JournalActivity } from '@/desktop/journal/activity';
import type { Storage } from '@/desktop/persistence/storage';
import type { SettingsService } from '@/desktop/preferences/settings';
import type { DeclaredCommands } from '@/desktop/terminals/declared-commands';
import type { WorkspaceDefinitions } from '@/desktop/workspaces/definitions';
import type { FoundWorkspaces } from '@/desktop/workspaces/found-workspaces';
import type { RememberedFolders } from './remembered-folders';
import type { WindowRecords } from './window-records';
import type { WorkspaceSessions } from './workspace-sessions';
import { mergeChanged } from './workspace-sessions';

interface SavePorts {
  sessions: Pick<WorkspaceSessions, 'folderHistory' | 'persist' | 'closeAndPersist'>;
  storage: Pick<Storage, 'save' | 'layoutProtected'>;
  settings: Pick<SettingsService, 'snapshot'>;
  records: Pick<WindowRecords, 'assignWorkspace'>;
  folders: Pick<RememberedFolders, 'forget'>;
  chats: Pick<Chats, 'retain'>;
  activity: Pick<JournalActivity, 'at' | 'run'>;
  declaredCommands: Pick<DeclaredCommands, 'clearHistory'>;
  foundWorkspaces: Pick<FoundWorkspaces, 'clearHistory' | 'historyChanged'>;
  definitions: Pick<WorkspaceDefinitions, 'clearFoundOffers'>;
  settingsChanged(): void;
  diagnoseFailure(error: unknown): void;
  emit(event: DesktopEvent, except?: number): void;
}

/** Workspaces as their windows save them: merged, written and told to the other windows. */
export class WorkspaceSaves {
  constructor(private readonly ports: SavePorts) {}

  /** Saved state with the preferences of config.jsonc, which has the only say in them. */
  withPreferences(state: SavedState): SavedState {
    const snapshot = this.ports.settings.snapshot();
    return {
      ...state,
      ui: snapshot.ui,
      look: snapshot.look,
      preferencesRevision: snapshot.revision,
    };
  }
  write(state: SavedState): Promise<void> {
    return this.ports.storage.save(this.withPreferences(state));
  }
  /** Lets go of a closed window's workspace. */
  async windowClosed(owner: number): Promise<void> {
    await this.ports.sessions.closeAndPersist(owner, async (state) => {
      if (!this.ports.storage.layoutProtected) await this.write(state);
    });
  }

  async save(
    input: SavedState,
    sender: number,
    visitSave?: FolderVisitSave,
  ): Promise<FolderVisitReply> {
    const { sessions, activity } = this.ports;
    const forgotten = visitSave?.clear
      ? [
          ...new Set([
            ...(visitSave.forgotten ?? []),
            ...Object.keys(sessions.folderHistory().visits),
          ]),
        ]
      : (visitSave?.forgotten ?? []);
    this.ports.chats.retain(
      sender,
      new Set(
        input.workspaces.flatMap((space) =>
          space.panes.flatMap((pane) => (pane.type === 'chat' ? [pane.conversationID] : [])),
        ),
      ),
    );
    const active = input.workspaces.find((space) => space.id === input.activeWorkspace);
    const state = await activity.at(
      { workspaceID: input.activeWorkspace, planeID: active?.activePane },
      () =>
        activity.run('workspace', 'save', () =>
          sessions.persist(sender, input, (merged) => this.write(merged), visitSave),
        ),
    );
    // The response acknowledges visits; shared events only refresh a sender when the merge changed.
    const history = sessions.folderHistory();
    if (visitSave?.clear || forgotten.length) this.ports.folders.forget(forgotten);
    if (visitSave?.clear) await this.clearHistoryRecords();
    else this.ports.foundWorkspaces.historyChanged();
    state.visits = history.visits;
    this.ports.emit(
      {
        type: 'workspaces',
        state,
        visitSaveID: visitSave?.id,
        folderHistoryRevision: history.revision,
        folderClearRevision: history.clearRevision,
        folderClearID: history.clearID,
        folderAliases: history.aliases,
      },
      mergeChanged(input, state) ? undefined : sender,
    );
    this.ports.records.assignWorkspace(sender, input.activeWorkspace);
    this.ports.settingsChanged();
    return history;
  }
  /** Clear recent folders: what Viewer learned from folder history goes with it. */
  async clearHistoryRecords(): Promise<void> {
    const results = await Promise.allSettled([
      Promise.resolve().then(() => this.ports.declaredCommands.clearHistory()),
      Promise.resolve().then(() => this.ports.foundWorkspaces.clearHistory()),
      Promise.resolve().then(() => this.ports.definitions.clearFoundOffers()),
    ]);
    for (const result of results)
      if (result.status === 'rejected') this.ports.diagnoseFailure(result.reason);
  }
}
