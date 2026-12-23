/**
 * A window whose renderer crashed, or hung past its grace, saves nothing more. Closing it, a backup
 * and Quit go ahead with what it saved last, never asking a dead renderer and never timing out.
 */
import path from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { Storage } from '@/desktop/persistence/storage';
import { temporaryRoot } from '@tools/temporary';
import { describe, expect, it, vi } from 'vitest';
import { createSettingHandlers } from '@/desktop/ipc/setting-handlers';
import { WindowLifetime } from '@/desktop/windows/window-lifetime';
import { WindowSaves } from '@/desktop/windows/window-saves';
import { lifetimePorts, stubWindow, windowRecords } from './support/window-records';

vi.mock('electron', () => ({ ipcMain: { removeHandler: vi.fn() } }));
type SavePorts = ConstructorParameters<typeof WindowSaves>[0];

function fixture() {
  const windows = windowRecords();
  const workspace = stubWindow(1);
  const settings = stubWindow(2);
  windows.records.add(workspace.window, 'viewer');
  windows.records.add(settings.window, 'settings');
  windows.records.require(1).ready = true;
  windows.records.setSettingsReady(2, true);
  const store = () => ({ flush: vi.fn(async () => {}) });
  const stores = {
    storage: { ...store(), layoutProtected: false } as SavePorts['stores']['storage'],
    settings: store(),
    buffers: store(),
    notes: store(),
    fabrication: store(),
    chats: { ...store(), stopOwner: vi.fn(async () => {}) },
  };
  const saves = new WindowSaves({ records: windows.records, stores });
  const flushes = saves.requests;
  const lifetime = new WindowLifetime({ ...lifetimePorts(windows), flushes });
  /** The renderer answers each flush it is sent, as a working window does. */
  const answer = ({ contents }: ReturnType<typeof stubWindow>) => {
    const event = contents.send.mock.calls.at(-1)?.[1];
    if (event && 'token' in event) flushes.acknowledge(event.token, contents.id, { ok: true });
  };
  return { ...windows, saves, lifetime, flushes, stores, workspace, settings, answer };
}

const sentFlushes = ({ sent }: ReturnType<typeof stubWindow>) =>
  sent.filter((event) => event.type.startsWith('flush')).length;

describe('a stopped window', () => {
  it('ends the save it was waiting for, as saved, when its renderer stops', async () => {
    const f = fixture();
    const closing = f.saves.saveWindow(f.workspace.window);
    await vi.waitFor(() => expect(sentFlushes(f.workspace)).toBe(1));
    f.lifetime.stopped(f.workspace.window, 'gone');
    await expect(closing).resolves.toBeUndefined();
  });

  it('closes without asking a crashed renderer, and asks the reloaded one once it is ready', async () => {
    const f = fixture();
    f.lifetime.stopped(f.workspace.window, 'gone');
    await f.saves.saveWindow(f.workspace.window);
    expect(sentFlushes(f.workspace)).toBe(0);
    // reloaded, it answers a save only once it has published its commands again
    f.lifetime.resumed(f.workspace.window);
    await f.saves.saveWindow(f.workspace.window);
    expect(sentFlushes(f.workspace)).toBe(0);
    f.records.require(1).ready = true;
    const closing = f.saves.saveWindow(f.workspace.window);
    await vi.waitFor(() => expect(sentFlushes(f.workspace)).toBe(1));
    f.answer(f.workspace);
    await expect(closing).resolves.toBeUndefined();
  });

  it('skips a hung workspace window and Settings at Quit, and asks them again once they answer', async () => {
    const f = fixture();
    f.lifetime.stopped(f.workspace.window, 'unresponsive');
    f.lifetime.stopped(f.settings.window, 'unresponsive');
    await expect(f.saves.saveAll()).resolves.toBeUndefined();
    expect(sentFlushes(f.workspace) + sentFlushes(f.settings)).toBe(0);
    f.lifetime.resumed(f.workspace.window);
    f.lifetime.resumed(f.settings.window);
    const quitting = f.saves.saveAll();
    await vi.waitFor(() => expect(sentFlushes(f.settings)).toBe(1));
    f.answer(f.settings);
    await vi.waitFor(() => expect(sentFlushes(f.workspace)).toBe(1));
    f.answer(f.workspace);
    await expect(quitting).resolves.toBeUndefined();
  });

  it('hands a stopped window to an agent task at once, with what it saved last', async () => {
    vi.useFakeTimers();
    try {
      const f = fixture();
      f.lifetime.stopped(f.workspace.window, 'unresponsive');
      // no answer can come, so no save is asked for and nothing waits for one
      await expect(f.saves.saveForTask(1)).resolves.toBeUndefined();
      expect(sentFlushes(f.workspace)).toBe(0);
      // a window that answers again is asked, and stopping during the save ends it as saved
      f.lifetime.resumed(f.workspace.window);
      const handing = f.saves.saveForTask(1);
      expect(sentFlushes(f.workspace)).toBe(1);
      f.lifetime.stopped(f.workspace.window, 'gone');
      await expect(handing).resolves.toBeUndefined();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('skips flushing Settings before settingsGet marks it ready, flushes once ready, and clears ready on reload', async () => {
    const f = fixture();
    f.records.setSettingsReady(2, false);
    const reopened = stubWindow(9);
    f.lifetime.attach(reopened.window, 'settings');
    const handlers = createSettingHandlers({
      settings: {
        load: vi.fn(async () => {}),
        snapshot: vi.fn(() => ({ revision: 0, settings: {}, ui: {}, look: 'dark' })),
      },
      credentials: { load: vi.fn(async () => {}), ids: () => [] },
      backups: { request: vi.fn() },
      fileAccess: {
        scoped: false,
        remember: vi.fn(),
        allowOnce: vi.fn(),
        require: vi.fn(),
      },
      window: () => reopened.window,
      isSettings: (owner: number) => f.records.hasRole(owner, 'settings'),
      markSettingsReady: (owner: number) => f.records.setSettingsReady(owner, true),
    } as unknown as Parameters<typeof createSettingHandlers>[0]);
    const settingsFlush = f.stores.settings.flush;

    // Before Settings calls settingsGet, flushSettings skips the renderer round-trip.
    await f.saves.saveSettingsWindow(reopened.window);
    expect(sentFlushes(reopened)).toBe(0);
    expect(settingsFlush).toHaveBeenCalledTimes(1);

    // settingsGet marks Settings ready, so flushSettings requests a flush from it.
    await handlers.settingsGet([], 9);
    const saving = f.saves.saveSettingsWindow(reopened.window);
    await vi.waitFor(() => expect(sentFlushes(reopened)).toBe(1));
    f.answer(reopened);
    await expect(saving).resolves.toBeUndefined();
    expect(settingsFlush).toHaveBeenCalledTimes(2);

    // Top-level navigation clears ready until the reloaded renderer calls settingsGet again.
    reopened.contents.emit('did-start-navigation', {}, 'viewer-app://app/settings', false, true);
    await f.saves.saveSettingsWindow(reopened.window);
    expect(sentFlushes(reopened)).toBe(1);
    expect(settingsFlush).toHaveBeenCalledTimes(3);

    // render-process-gone also clears ready.
    await handlers.settingsGet([], 9);
    reopened.contents.emit('render-process-gone');
    await f.saves.saveSettingsWindow(reopened.window);
    expect(sentFlushes(reopened)).toBe(1);
    expect(settingsFlush).toHaveBeenCalledTimes(4);
  });
});

it('flushes documents on close and quit when a newer layout is protected', async () => {
  const f = fixture();
  const storage = new Storage(
    path.join(await temporaryRoot('viewer-retained-close-'), 'state.json'),
  );
  const original = '{"version":999}';
  await writeFile(storage.file, original);
  await storage.load();
  f.stores.storage = storage;
  f.workspace.contents.send.mockImplementation((_channel, event) => {
    if (!('token' in event)) return;
    f.flushes.acknowledge(
      event.token,
      1,
      event.type === 'flush-documents'
        ? { ok: true }
        : { ok: false, code: 'STATE_RETAINED', error: 'Protected' },
    );
  });
  f.settings.contents.send.mockImplementation((_channel, event) => {
    if ('token' in event) f.flushes.acknowledge(event.token, 2, { ok: true });
  });
  await f.saves.saveWindow(f.workspace.window);
  await f.saves.saveAll();
  for (const name of ['notes', 'chats', 'fabrication'] as const)
    expect(f.stores[name].flush).toHaveBeenCalledTimes(2);
  expect(f.stores.buffers.flush).toHaveBeenCalledTimes(3);
  expect(await readFile(storage.file, 'utf8')).toBe(original);
});

it('fails a save at once when its window has closed, rather than waiting for the timeout', async () => {
  const f = fixture();
  // the window closes while its conversations stop, before its renderer can be asked
  f.stores.chats.stopOwner.mockImplementation(async () => {
    Object.defineProperty(f.workspace.window, 'webContents', {
      get: () => {
        throw new Error('Object has been destroyed');
      },
    });
  });
  await expect(f.saves.saveWindow(f.workspace.window)).rejects.toMatchObject({
    code: 'PERSISTENCE_SEND_FAILED',
  });
});
