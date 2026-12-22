// @vitest-environment jsdom
/**
 * Sizes, the files plane's view of what takes the space: the largest item first with its size and
 * its part of the folder, the way down and up on the arrow keys, and a whole disk or the home
 * folder measured only when the person asks.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { FileEntry } from '@/domain/contracts';
import type { DiskUsage, DiskUsageAction, DiskUsageItem } from '@/domain/files/disk-usage';
import { FolderExplorer } from '@/renderer/explorer/FolderExplorer';
import { noteUsageChange } from '@/renderer/explorer/usage';
import { CommandsContext } from '@/renderer/commands/context';
import { CommandRegistry } from '@/renderer/commands/registry';
import { WorkspaceContext, type WorkspaceController } from '@/renderer/workspace/context';
import { activeWorkspace, flushState, getState, initialize } from '@/renderer/state/store';
import { updatePane } from '@/renderer/state/panes';
import { flushPreferences, resetPreferences } from '@/renderer/state/preferences';
import { stubListLayout } from './support/list-layout';

const home = '/Users/a';
const work = home + '/Work';
const entry = (folder: string, name: string, extra: Partial<FileEntry> = {}): FileEntry => ({
  path: `${folder}/${name}`,
  parent: folder,
  name,
  extension: '',
  kind: 'file',
  directory: false,
  size: 10,
  modified: 1,
  created: 1,
  hidden: false,
  mime: '',
  identity: `${folder}/${name}`,
  ...extra,
});
const directory = { kind: 'directory', directory: true } as const;
const entriesOf = (folder: string) => [
  entry(folder, 'Archive', directory),
  entry(folder, 'Cloud', directory),
  entry(folder, 'Films', directory),
  entry(folder, 'notes.txt'),
  entry(folder, '.cache', { ...directory, hidden: true }),
];
const items: DiskUsageItem[] = [
  { name: 'Archive', bytes: 250_000 },
  { name: 'Cloud', bytes: 0, state: 'not-downloaded' },
  { name: 'Films', bytes: 700_000 },
  { name: 'notes.txt', bytes: 40_000 },
  { name: '.cache', bytes: 10_000 },
];
const measured = (folder: string, extra: Partial<DiskUsage> = {}): DiskUsage => ({
  folder,
  running: false,
  partial: false,
  measuredAt: Date.now(),
  bytes: 1_000_000,
  files: 12,
  unread: 0,
  notDownloaded: 1,
  otherDisks: 0,
  items,
  ...extra,
});
const unknown = (folder: string) =>
  measured(folder, { measuredAt: undefined, bytes: 0, files: 0, notDownloaded: 0, items: [] });
const diskUsage = vi.fn<(action: DiskUsageAction, folder: string) => Promise<DiskUsage>>();

beforeEach(() => {
  stubListLayout();
  diskUsage.mockReset().mockImplementation(async (_, folder) => measured(folder));
  const viewer: Record<string, unknown> = {
    list: vi.fn(async (folder: string) => ({
      path: folder,
      parent: '/Users',
      entries: entriesOf(folder),
    })),
    stat: vi.fn(async (path: string) => ({ identity: path })),
    onEvent: () => () => {},
    diskUsage,
    settingsPatch: vi.fn(async () => ({
      ...getState().settings,
      revision: getState().settings.revision + 1,
    })),
  };
  window.viewer = new Proxy(viewer, {
    get: (target, key: string) => target[key] ?? (async () => undefined),
  }) as unknown as typeof window.viewer;
  initialize({ home, platform: 'darwin', state: null, locations: [], openPaths: [] });
});
afterEach(async () => {
  cleanup();
  await flushPreferences();
  await flushState(false);
  resetPreferences();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const paneID = () => activeWorkspace().panes[0]!.id;
const pane = () => {
  const [first] = activeWorkspace().panes;
  if (first?.type !== 'folder') throw new Error('The sample starts with a files plane.');
  return first;
};
function show(path: string) {
  updatePane(paneID(), { path, sizes: true });
  const registry = new CommandRegistry();
  const workspace = new Proxy({}, { get: () => vi.fn() }) as WorkspaceController;
  render(
    <CommandsContext.Provider value={registry}>
      <WorkspaceContext.Provider value={workspace}>
        <FolderExplorer id={paneID()} />
      </WorkspaceContext.Provider>
    </CommandsContext.Provider>,
  );
  return registry;
}
const rows = () => screen.getAllByRole('option').map((row) => row.textContent);
const surface = () => document.querySelector<HTMLElement>('.folder-explorer')!;
const command = (registry: CommandRegistry, id: string) =>
  registry.list({ paneID: paneID(), ids: [id], scope: 'folder' })[0];

describe('the Sizes view', () => {
  it('lists the largest first with its size and part, and says what it left out', async () => {
    show(work);
    await waitFor(() => expect(rows()[0]).toContain('Films'));
    expect(rows()).toEqual([
      'Films700 KB70%',
      'Archive250 KB25%',
      'notes.txt40 KB4.0%',
      'CloudIn iCloud only',
    ]);
    expect(diskUsage).toHaveBeenCalledWith('measure', work);
    expect(
      screen.getByText('12 files · 10 KB in hidden items · 1 item only in iCloud'),
    ).toBeTruthy();
    expect(document.querySelector('.file-head')).toBeNull();
  });

  it('goes into the folder under the cursor with → and keeps the view there', async () => {
    const registry = show(work);
    await waitFor(() => expect(rows()[0]).toContain('Films'));
    fireEvent.click(screen.getAllByRole('option')[0]!);
    fireEvent.keyDown(surface(), { key: 'ArrowRight' });
    expect(pane()).toMatchObject({ path: work + '/Films', sizes: true });
    await waitFor(() => expect(diskUsage).toHaveBeenCalledWith('measure', work + '/Films'));
    await waitFor(() => expect(command(registry, 'parent')).toBeDefined());
    fireEvent.keyDown(surface(), { key: 'ArrowLeft' });
    expect(pane().path).toBe(work);
  });

  it('leaves the folder’s own view as it was, and gives way to the view chosen next', async () => {
    const mode = pane().mode;
    const registry = show(work);
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(pane().mode).toBe(mode);
    await act(async () => void (await registry.run(command(registry, 'view-grid')!)));
    expect(pane().sizes).toBeUndefined();
    expect(document.querySelector('.usage-line')).toBeNull();
    await act(async () => void (await registry.run(command(registry, 'view-sizes')!)));
    expect(pane().sizes).toBe(true);
  });

  it('measures the home folder only when asked', async () => {
    diskUsage.mockImplementation(async (action, folder) =>
      action === 'read' ? unknown(folder) : measured(folder),
    );
    show(home);
    const button = await screen.findByRole('button', { name: 'Measure Sizes' });
    expect(diskUsage.mock.calls.every(([action]) => action === 'read')).toBe(true);
    fireEvent.click(button);
    await waitFor(() => expect(rows()[0]).toContain('Films'));
    expect(diskUsage).toHaveBeenCalledWith('again', home);
  });

  it('keeps the rows in their order while one is selected', async () => {
    const usage = [
      measured(work),
      measured(work, { items: [{ name: 'Archive', bytes: 900_000 }] }),
    ];
    diskUsage.mockImplementation(async (action) => usage[action === 'again' ? 1 : 0]!);
    show(work);
    await waitFor(() => expect(rows()[0]).toContain('Films'));
    fireEvent.click(screen.getAllByRole('option')[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Measure again' }));
    await waitFor(() => expect(rows()[1]).toBe('Archive900 KB90%'));
    expect(rows()[0]).toContain('Films');
  });

  it('says that a large folder changed, and measures a small one again by itself', async () => {
    let files = 80_000;
    diskUsage.mockImplementation(async (_, folder) => measured(folder, { files }));
    show(work);
    await waitFor(() => expect(rows()[0]).toContain('Films'));
    vi.useFakeTimers({ now: Date.now() + 1000 });
    try {
      act(() => noteUsageChange(work + '/Films/new.mov'));
      expect(screen.getByRole('status').textContent).toContain('Changed since');
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(diskUsage).not.toHaveBeenCalledWith('again', work);
      files = 80;
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Measure again' })));
      diskUsage.mockClear();
      vi.setSystemTime(Date.now() + 1000);
      act(() => noteUsageChange(work + '/Films/second.mov'));
      await act(() => vi.advanceTimersByTimeAsync(2500));
      expect(diskUsage).toHaveBeenCalledWith('again', work);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops a measurement and keeps what it found', async () => {
    diskUsage.mockImplementation(async (action, folder) =>
      measured(folder, { running: action !== 'stop', partial: true }),
    );
    show(work);
    fireEvent.click(await screen.findByRole('button', { name: 'Stop measuring' }));
    await screen.findByText('Stopped before the end');
    expect(rows()[0]).toContain('Films');
    expect(getState().activePane).toBe(paneID());
  });
});
