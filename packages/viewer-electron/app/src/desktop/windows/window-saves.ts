import type { BrowserWindow } from 'electron';
import type { UnsavedWork } from '@/domain/editing/unsaved-work';
import type { Chats } from '@/desktop/chat/service';
import type { TextBuffers } from '@/desktop/editing/text-buffers';
import type { Notes } from '@/desktop/editing/notes';
import type { FabricationChecks } from '@/desktop/fabrication/service';
import type { Storage } from '@/desktop/persistence/storage';
import type { SettingsService } from '@/desktop/preferences/settings';
import { sendEvent } from '@/desktop/ipc/events';
import { WindowFlushRequests } from './flush-requests';
import type { WindowRecord, WindowRecords } from './window-records';

/** The stores a workspace window writes. */
interface WindowStores {
  storage: Pick<Storage, 'flush' | 'layoutProtected'>;
  settings: Pick<SettingsService, 'flush'>;
  buffers: Pick<TextBuffers, 'flush'>;
  notes: Pick<Notes, 'flush'>;
  chats: Pick<Chats, 'flush' | 'stopOwner'>;
  fabrication: Pick<FabricationChecks, 'flush'>;
}
interface SavePorts {
  records: Pick<WindowRecords, 'get' | 'readyWindows' | 'settingsWindows'>;
  stores: WindowStores;
}

/** Saves what the windows hold: as one closes, before an agent takes it, for a backup, at Quit. */
export class WindowSaves {
  /** The saves asked of the renderers, which they acknowledge. */
  readonly requests = new WindowFlushRequests();
  /** Work held only in memory, as each window last reported it. */
  readonly unsaved = new Map<number, readonly UnsavedWork[]>();
  private saving?: Promise<void>;

  constructor(private readonly ports: SavePorts) {}

  /** Work held only in memory, in one window or in every open one. */
  unsavedWork(window?: BrowserWindow): readonly UnsavedWork[] {
    const windows = window ? [window] : this.ports.records.readyWindows();
    return windows.flatMap((item) =>
      item.isDestroyed() ? [] : (this.unsaved.get(item.webContents.id) ?? []),
    );
  }

  async saveSettingsWindow(window: BrowserWindow): Promise<void> {
    if (window.isDestroyed()) return;
    const owner = window.webContents.id;
    const record = this.ports.records.get(owner);
    if (record) await this.askRenderer(owner, record, 'flush-settings');
    await this.ports.stores.settings.flush();
  }
  async saveWindow(window: BrowserWindow): Promise<void> {
    if (window.isDestroyed()) throw new Error('The window closed before its changes were saved.');
    const owner = window.webContents.id;
    const record = this.ports.records.get(owner);
    if (!record || record.role !== 'viewer')
      throw new Error('This isn’t an open workspace window, so it has nothing to save.');
    await this.ports.stores.chats.stopOwner(owner);
    await this.askRenderer(
      owner,
      record,
      this.ports.stores.storage.layoutProtected ? 'flush-documents' : 'flush',
    );
    await this.saveStores();
  }
  /** Saves the person's existing drafts before an agent task takes their window, since agent
   * dispatch then blocks private-note IPC. */
  async saveForTask(owner: number): Promise<void> {
    const record = this.ports.records.get(owner);
    if (!record || record.window.isDestroyed())
      throw new Error('The selected workspace window closed.');
    await this.askRenderer(owner, record, 'flush');
  }
  /** Snapshots editors without cancelling an active conversation or its process ownership. */
  async saveForBackup(scope?: 'workspace'): Promise<void> {
    const kind = scope === 'workspace' ? 'flush-workspace' : 'flush';
    await Promise.all(
      this.ports.records
        .readyWindows()
        .map((window) => this.request(window.webContents.id, window, kind)),
    );
  }
  /** The stores a workspace window writes: flushed as it closes, and before a backup. */
  async saveStores(scope?: 'workspace'): Promise<void> {
    const { storage, settings, buffers, notes, chats, fabrication } = this.ports.stores;
    await Promise.all([
      storage.flush(),
      scope === 'workspace' ? undefined : settings.flush(),
      buffers.flush(),
      notes.flush(),
      chats.flush(),
      fabrication.flush(),
    ]);
  }
  /** Every window, once: a second call while one runs waits for the same save. */
  saveAll(): Promise<void> {
    if (this.saving) return this.saving;
    this.saving = this.saveEveryWindow().finally(() => {
      this.saving = undefined;
    });
    return this.saving;
  }
  private async saveEveryWindow(): Promise<void> {
    const { records, stores } = this.ports;
    await Promise.all(records.settingsWindows().map((window) => this.saveSettingsWindow(window)));
    await Promise.all(records.readyWindows().map((window) => this.saveWindow(window)));
    // notes and chats also flush as dispose closes them
    await Promise.all([stores.storage.flush(), stores.settings.flush(), stores.buffers.flush()]);
  }

  /** Asks a window's renderer to save, once it is ready and so can answer. A stopped window is not
   * asked: what it saved last is what it has. */
  private async askRenderer(
    owner: number,
    record: WindowRecord,
    kind: 'flush' | 'flush-documents' | 'flush-settings',
  ): Promise<void> {
    if (!record.ready || record.stopped) return;
    await this.request(owner, record.window, kind);
  }
  private request(
    owner: number,
    window: BrowserWindow,
    kind: 'flush' | 'flush-workspace' | 'flush-documents' | 'flush-settings',
  ): Promise<void> {
    // straight to the window: one that has closed fails its save at once, not after the timeout
    return this.requests.request(owner, kind, (token) =>
      sendEvent(window.webContents, { type: kind, token }),
    );
  }
}
