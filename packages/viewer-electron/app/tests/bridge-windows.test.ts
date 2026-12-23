/**
 * A request can outlive the window that sent it: the bridge reaches a window only through
 * `WindowRecords.require` and `requireWindow`, which report a closed window instead of crashing on it,
 * and parents a dialog to the window that asked rather than to whichever is selected.
 */
import { mkdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BrowserWindow } from 'electron';
import { describe, expect, it, vi } from 'vitest';

const electronMock = vi.hoisted(() => ({
  dialog: {
    showOpenDialog: vi.fn(),
    showMessageBox: vi.fn(),
  },
  ipcMain: { removeHandler: vi.fn() },
  app: { getPath: vi.fn(() => os.tmpdir()) },
}));
vi.mock('electron', () => electronMock);

import { Desktop } from '@/desktop/bridge';
import { AgentAccess } from '@/desktop/agents/agent-access';
import { AgentAccessChanges } from '@/desktop/agents/access-changes';
import type { ApiHandlers } from '@/desktop/ipc/schemas';
import { WindowLifetime } from '@/desktop/windows/window-lifetime';
import { lifetimePorts, stubWindow, windowRecords } from './support/window-records';
import { FileAccess } from '@/desktop/files/file-access';
import { SettingsService } from '@/desktop/preferences/settings';
import { windowDialogs } from '@/desktop/native/window-dialogs';
import { Resources } from '@/desktop/previews/resources';
import type { DesktopEvent } from '@/domain/contracts';
import { temporaryRoot } from '@tools/temporary';

const source = (file: string) =>
  readFileSync(new URL(`../src/desktop/${file}`, import.meta.url), 'utf8');
const bridge = source('bridge.ts');
// the handler groups that reach a window through the bridge's lookups
const handlers = [
  'access',
  'application',
  'automation',
  'media',
  'pasteboard',
  'setting',
  'window',
].map((group) => source(`ipc/${group}-handlers.ts`));
const windowModules = [
  'agents/access-changes',
  'speech/desktop-speech',
  'windows/agent-dispatch',
  'windows/private-trash-review',
  'windows/window-lifetime',
  'windows/window-records',
  'windows/window-saves',
].map((module) => source(`${module}.ts`));

it('looks up windows only through the checked helpers', () => {
  for (const file of [bridge, ...windowModules]) {
    expect(file).not.toMatch(/records\.(?:get|window|target)\([^)]*\)!/);
    expect(file).not.toMatch(/\.front(?:Window)?!/);
  }
  for (const group of handlers) expect(group).not.toMatch(/[wW]indow\([^)]*\)!/);
  const { records } = windowRecords();
  expect(() => records.requireWindow(1)).toThrow('The window closed before Viewer could finish.');
  const { window } = stubWindow(1);
  records.add(window, 'viewer');
  expect(records.requireWindow(1)).toBe(window);
  vi.mocked(window.isDestroyed).mockReturnValue(true);
  expect(() => records.requireWindow(1)).toThrow('The window closed before Viewer could finish.');
});

describe('Desktop window targeting and native dialog boundaries', () => {
  it('keeps news of a server and of its folders from a window while an agent drives it', () => {
    const desktop = Object.create(Desktop.prototype) as Desktop;
    const windows = windowRecords();
    const { records, dispatches } = windows;
    Object.assign(desktop, { ...windows, options: {} });
    const person = stubWindow(1);
    const driven = stubWindow(2);
    records.add(person.window, 'viewer');
    records.add(driven.window, 'viewer');
    const onServer = 'viewer-sftp://server01/srv';
    const news: DesktopEvent[] = [
      { type: 'folder-changed', path: onServer },
      { type: 'watch-error', path: onServer, message: 'The server went away.' },
      { type: 'remote', connections: [] },
      { type: 'folder-changed', path: '/Users/al/Projects' },
    ];
    dispatches.run(2, 'agent-request-1', () => {
      for (const event of news) desktop.emit(event);
    });
    expect(person.sent).toEqual(news);
    expect(driven.sent).toEqual([{ type: 'folder-changed', path: '/Users/al/Projects' }]);
    // between an agent's requests the window is the person's
    desktop.emit(news[0]!);
    expect(driven.sent).toHaveLength(2);
  });

  it('delivers menu commands only to the targeted workspace window, never to unfocused peers', () => {
    const { records } = windowRecords();
    const first = stubWindow(1);
    const second = stubWindow(2);
    const settings = stubWindow(3);
    records.add(first.window, 'viewer');
    records.add(second.window, 'viewer');
    records.add(settings.window, 'settings');

    records.sendCommand('trash', first.window);
    expect(first.sent).toEqual([{ type: 'command', command: 'trash' }]);
    expect(second.sent).toEqual([]);
    expect(settings.sent).toEqual([]);

    // Without a focused target (e.g. a native sheet held focus), fall back to the active viewer window only.
    records.sendCommand('paste');
    expect(first.sent).toHaveLength(1);
    expect(second.sent).toEqual([{ type: 'command', command: 'paste' }]);
    expect(settings.sent).toEqual([]);

    // A non-viewer target must never redirect onto a background workspace window.
    records.sendCommand('duplicate', settings.window);
    expect(first.sent).toHaveLength(1);
    expect(second.sent).toHaveLength(1);
    expect(settings.sent).toEqual([]);
  });

  it('requires a native folder panel when authorizing an agent folder in the direct build', async () => {
    electronMock.dialog.showOpenDialog.mockReset();
    electronMock.dialog.showMessageBox.mockReset();
    const root = await temporaryRoot('viewer-agent-folder-');
    const dataPath = path.join(root, 'data');
    const home = path.join(root, 'home');
    const targetDir = path.join(root, 'target');
    await mkdir(dataPath, { recursive: true });
    await mkdir(home, { recursive: true });
    await mkdir(targetDir, { recursive: true });

    const settings = new SettingsService(
      dataPath,
      home,
      () => false,
      () => {},
    );
    await settings.load();
    const access = new AgentAccess(dataPath, () => {
      const snapshot = settings.snapshot();
      return { ...snapshot.settings.agents, revision: snapshot.revision };
    });
    const fileAccess = new FileAccess(dataPath);

    const desktop = Object.create(Desktop.prototype) as Desktop;
    const windows = windowRecords();
    const agentAccess = new AgentAccessChanges({
      broker: {
        access,
        checkFolders: async () => {},
        start: async () => {},
        close: async () => {},
      },
      settings,
      window: (owner) => windows.records.window(owner),
      // the third argument asks for the system's panel, as the desktop does
      chooseFolder: (owner) =>
        Reflect.get(desktop, 'chooseFolder').call(desktop, owner, undefined, true),
    });
    expect(bridge).toContain('this.chooseFolder(owner, undefined, true)');
    Object.assign(desktop, {
      ...windows,
      home,
      options: { qaRuntime: true },
      fileAccess,
      storage: { load: async () => ({ state: undefined }) },
      index: { refresh: async () => {} },
      lifetime: new WindowLifetime(lifetimePorts(windows)),
    });

    const publishedPrompts: string[] = [];
    const holder: { win?: BrowserWindow } = {};
    const { window: win } = stubWindow(1, (event) => {
      if (event.type === 'dialog' && event.prompt?.kind === 'file') {
        publishedPrompts.push(event.prompt.id);
        void windowDialogs(holder.win!, false)?.request({
          kind: 'choose',
          id: event.prompt.id,
          paths: [targetDir],
        });
      }
    });
    holder.win = win;
    desktop.attach(win, 'settings');
    await windowDialogs(win, false)!.request({ kind: 'current' });

    electronMock.dialog.showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: [targetDir],
    });

    await agentAccess.change({ kind: 'add-folder' }, 1);

    expect(electronMock.dialog.showOpenDialog).toHaveBeenCalledOnce();
    expect(publishedPrompts).toEqual([]);
    expect((await access.state()).roots).toContain(targetDir);
  });

  it('flushes openIn paths queued between bootstrap and commandsPublish when commandsPublish marks the window ready', () => {
    const desktop = Object.create(Desktop.prototype) as Desktop;
    const windows = windowRecords();
    const { records } = windows;
    Object.assign(desktop, { ...windows, transforms: {}, operations: {}, saves: {} });
    const { window, sent } = stubWindow(43);
    records.add(window, 'viewer', 'ws-1');
    records.openIn(43, ['/tmp/acknowledgments.txt']);
    expect(sent).toEqual([]);

    const handlers = Reflect.get(desktop, 'createHandlers').call(desktop) as ApiHandlers;
    const target = {
      workspaceID: 'ws-1',
      rootID: 'none',
      paneID: 'none',
      directory: '/tmp',
      selection: [],
    };
    handlers.commandsPublish([target, [], undefined, {}], 43);

    expect(sent).toEqual([{ type: 'open', paths: ['/tmp/acknowledgments.txt'] }]);
    records.openIn(43, ['/tmp/later.txt']);
    expect(sent.at(-1)).toEqual({ type: 'open', paths: ['/tmp/later.txt'] });
  });

  it('ignores subframe and in-place did-start-navigation and stops window-owned work only on top-level navigation', () => {
    const windows = windowRecords();
    const ports = lifetimePorts(windows);
    const { speech, fabrication, servers, taskRequests, personTaskWorkflows, watchers, previews } =
      ports.services;
    const { window, contents: wc } = stubWindow(20);
    new WindowLifetime(ports).attach(window, 'viewer', 'ws-1');

    // Subframe and in-place navigations must not stop active window-owned services.
    wc.emit('did-start-navigation', {}, 'viewer-html://preview/index.html', false, false);
    wc.emit('did-start-navigation', {}, 'viewer-app://app/#section', true, true);
    expect(speech.stopOwner).not.toHaveBeenCalled();
    expect(fabrication.stopOwner).not.toHaveBeenCalled();
    expect(servers.stopOwner).not.toHaveBeenCalled();
    expect(taskRequests.stopOwner).not.toHaveBeenCalled();
    expect(personTaskWorkflows.stopOwner).not.toHaveBeenCalled();
    expect(watchers.stopOwner).not.toHaveBeenCalled();
    expect(previews.stopOwner).not.toHaveBeenCalled();

    // Top-level non-in-place navigation stops all window-owned services.
    wc.emit('did-start-navigation', {}, 'viewer-app://app/reload', false, true);
    expect(speech.stopOwner).toHaveBeenCalledExactlyOnceWith(20);
    expect(fabrication.stopOwner).toHaveBeenCalledExactlyOnceWith(20);
    expect(servers.stopOwner).toHaveBeenCalledExactlyOnceWith(20);
    expect(taskRequests.stopOwner).toHaveBeenCalledExactlyOnceWith(20);
    expect(personTaskWorkflows.stopOwner).toHaveBeenCalledExactlyOnceWith(20);
    expect(watchers.stopOwner).toHaveBeenCalledExactlyOnceWith(20);
    expect(previews.stopOwner).toHaveBeenCalledExactlyOnceWith(20);

    // Renderer crash also stops window-owned watches and services.
    wc.emit('render-process-gone', {}, { reason: 'crashed' });
    expect(watchers.stopOwner).toHaveBeenCalledTimes(2);
    expect(watchers.stopOwner).toHaveBeenLastCalledWith(20);
  });

  it('releases a closing window’s preview resource leases while peer windows keep theirs', async () => {
    const resources = new Resources(async () => {});
    const windows = windowRecords();
    const ports = lifetimePorts(windows);
    const lifetime = new WindowLifetime({
      ...ports,
      services: { ...ports.services, previews: resources },
    });
    const { watchers } = ports.services;

    const first = stubWindow(1);
    const second = stubWindow(2);
    lifetime.attach(first.window, 'viewer', 'ws-1');
    lifetime.attach(second.window, 'viewer', 'ws-2');

    const sample = await resources.grantBytes('/tmp', 'w1-sample.txt', Buffer.from('secret'), 1);
    await expect(resources.read(sample.id, undefined, 2)).rejects.toThrow('expired');
    expect(resources.release(sample.id, 2)).toBe(false);
    for (let index = 0; index < 255; index++) {
      await resources.grantBytes('/tmp', `w1-${index}.txt`, Buffer.from('a'), 1);
    }
    first.window.emit('closed');

    expect(watchers.stopOwner).toHaveBeenCalledExactlyOnceWith(1);

    await expect(resources.read(sample.id, undefined, 1)).rejects.toThrow('expired');
    await expect(
      resources.grantBytes('/tmp', 'w2-new.txt', Buffer.from('b'), 2),
    ).resolves.toMatchObject({ entry: { name: 'w2-new.txt' } });
  });

  it('aborts in-flight unkeyed grant and grantBytes when their owning window closes', async () => {
    let releaseAccess!: () => void;
    const accessGate = new Promise<void>((resolve) => {
      releaseAccess = resolve;
    });
    const access = vi.fn(() => accessGate);
    const resources = new Resources(access);
    const pendingGrant = resources.grant('/tmp/sample.txt', undefined, 7);
    const pendingBytes = resources.grantBytes('/tmp', 'in-flight.txt', Buffer.from('abc'), 7);
    await vi.waitFor(() => expect(access).toHaveBeenCalledTimes(2));

    const grantRejected = expect(pendingGrant).rejects.toThrow();
    const bytesRejected = expect(pendingBytes).rejects.toThrow();
    expect(resources.stopOwner(7)).toEqual([]);
    releaseAccess();

    await grantRejected;
    await bytesRejected;
    expect((Reflect.get(resources, 'grants') as Map<string, unknown>).size).toBe(0);
  });

  it('formats default backup and journal filenames using the local calendar date rather than UTC', async () => {
    const bridgeModule = await import('@/desktop/bridge');
    const localDateStamp = (bridgeModule as unknown as { localDateStamp(date?: Date): string })
      .localDateStamp;
    const fakeDate = {
      getFullYear: () => 2026,
      getMonth: () => 10,
      getDate: () => 5,
      toISOString: () => '2026-11-06T02:30:00.000Z',
    } as unknown as Date;
    expect(localDateStamp(fakeDate)).toBe('2026-11-05');
    expect(bridge).not.toContain('new Date().toISOString().slice(0, 10)');
  });

  it('does not direct users to a removed provider in Settings when API key pruning fails', () => {
    expect(bridge).not.toContain('Clear it again in Settings → Models.');
    expect(bridge).toContain(
      'A removed provider’s saved API key could not be cleared. Save Settings again after checking local storage permissions.',
    );
  });
});
