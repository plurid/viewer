/**
 * The desktop composes its services in one constructor, where one made too early would reach for
 * another that does not exist yet. This makes the whole of it, in a temporary profile, and closes it.
 */
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { Desktop } from '@/desktop/bridge';
import { schemas } from '@/desktop/ipc/schemas';
import { temporaryRoot } from '@tools/temporary';

const electron = vi.hoisted(() => ({ handle: vi.fn(), removeHandler: vi.fn() }));
vi.mock('electron', () => ({
  app: { getVersion: () => '0.0.0', getPath: () => '/fixtures' },
  ipcMain: electron,
  nativeTheme: { shouldUseDarkColors: true },
  shell: {},
  clipboard: {},
  safeStorage: {},
  systemPreferences: {},
  Notification: { isSupported: () => false },
}));
vi.mock('@/desktop/native/macos-files', () => ({
  macFiles: () => ({ dismissFilePanels: () => {}, clipboardVersion: () => 0 }),
}));

it('makes every service and a handler for every method, and closes them all', async () => {
  const root = await temporaryRoot('viewer-composition-');
  const report = vi.fn();
  const desktop = new Desktop(root, () => true, {
    openSettings: async () => {},
    worker: path.join(root, 'worker.cjs'),
    terminalWorker: path.join(root, 'terminal-worker.cjs'),
    ocr: path.join(root, 'ocr'),
    applications: path.join(root, 'applications'),
    fileBackend: 'thread',
    shellCommandHome: root,
    qaRuntime: true,
    diagnose: report,
    serviceError: report,
  });
  expect(electron.handle).toHaveBeenCalledExactlyOnceWith('viewer:request', expect.any(Function));
  const handlers = Reflect.get(desktop, 'createHandlers').call(desktop);
  expect(Object.keys(handlers).sort()).toEqual(Object.keys(schemas).sort());
  await desktop.prepareSettings();
  expect(desktop.windowPreferences().look).toBeDefined();
  // news before any window: every listener the desktop has takes it
  desktop.emit({
    type: 'file-changes',
    changes: [{ source: root + '/a', destination: root + '/b' }],
  });
  const steps: string[] = [];
  const add = desktop.closing.add.bind(desktop.closing);
  vi.spyOn(desktop.closing, 'add').mockImplementation((step) => {
    steps.push(step);
    return add(step);
  });
  await desktop.dispose();
  // a slow Quit logs these: each is a step's own code, never a value such as a path or a key
  expect(steps.length).toBeGreaterThan(60);
  for (const step of steps) {
    expect(step).toMatch(/^(?:async )?\(\) =>/);
    expect(step).not.toMatch(/['"`/]/);
  }
  expect(desktop.closing.size).toBe(0);
  expect(electron.removeHandler).toHaveBeenCalledWith('viewer:request');
  expect(report).not.toHaveBeenCalled();
});
