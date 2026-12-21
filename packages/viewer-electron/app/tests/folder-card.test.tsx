// @vitest-environment jsdom
/**
 * SPACE ON A FOLDER shows its card in Quick Preview, for a folder of this Mac and one on a server
 * alike: its size, how many items it holds, its path with a button that copies it, its dates and
 * what is inside. A whole disk, the home folder and a server's top folder are measured on request.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileEntry } from '../src/domain/contracts';
import type { FolderSizeTask } from '../src/domain/files/metadata';
import { CommandsContext } from '../src/renderer/commands/context';
import { quickPreviewRequest } from '../src/renderer/commands/quick-preview';
import { CommandRegistry } from '../src/renderer/commands/registry';
import { invalidateFolderSizes, receiveFolderSize } from '../src/renderer/explorer/sizes';
import { FolderCard, measuredOnRequest } from '../src/renderer/previews/FolderCard';
import { QuickPreview } from '../src/renderer/previews/QuickPreview';
import { addPane } from '../src/renderer/state/panes';
import {
  getState,
  initialize,
  previewSelection,
  quickPreview,
  updateFolderPresentation,
  useViewer,
} from '../src/renderer/state/store';
import { WorkspaceContext } from '../src/renderer/workspace/context';
import type { WorkspaceController } from '../src/renderer/workspace/context';

vi.mock('../src/renderer/previews/HeldPreview', () => ({
  HeldPreview: ({ path }: { path: string }) => <div data-testid="preview">{path}</div>,
}));
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.removeAttribute('open');
};

let names = 0;
/** A folder no earlier test measured or listed: both are remembered by path. */
const folder = (parent = '/Users/al/Jobs', changes: Partial<FileEntry> = {}): FileEntry => {
  const name = `Palmiste ${++names}`;
  return {
    path: `${parent}/${name}`,
    parent,
    name,
    extension: '',
    mime: 'inode/directory',
    kind: 'directory',
    directory: true,
    size: 96,
    created: new Date(2026, 10, 1, 9, 30).getTime(),
    modified: new Date(2026, 11, 2, 21, 45).getTime(),
    hidden: false,
    identity: name,
    ...changes,
  };
};
const inside = (parent: FileEntry, name: string, changes: Partial<FileEntry> = {}): FileEntry => ({
  ...parent,
  path: `${parent.path}/${name}`,
  parent: parent.path,
  name,
  extension: name.includes('.') ? name.split('.').pop()! : '',
  kind: 'file',
  directory: false,
  size: 1200,
  hidden: name.startsWith('.'),
  identity: name,
  ...changes,
});

const listings = new Map<string, FileEntry[]>();
const start = vi.fn(async (paths: string[]): Promise<FolderSizeTask> => ({
  id: `task:${paths.join()}`,
  paths,
  status: 'running',
  bytes: 0,
  files: 0,
  folders: 0,
  skipped: 0,
}));
const cancel = vi.fn(async () => {});
const writeText = vi.fn(async () => {});
const list = vi.fn(async (path: string) => ({
  path,
  parent: '',
  entries: listings.get(path) ?? [],
}));
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  Object.assign(window, {
    viewer: {
      list,
      stat: vi.fn(async (path: string) => ({ path, identity: path })),
      watch: vi.fn(async () => {}),
      unwatch: vi.fn(async () => {}),
      onEvent: vi.fn(() => () => {}),
      save: vi.fn(async () => {}),
      settingsPatch: vi.fn(async () => getState().settings),
      folderSizeStart: start,
      folderSizeCancel: cancel,
      clipboardWrite: writeText,
      applications: vi.fn(async () => ({ applications: [] })),
    },
  });
  initialize({ home: '/Users/al', platform: 'darwin', state: null, locations: [], openPaths: [] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const settle = (ms = 500) => act(() => vi.advanceTimersByTimeAsync(ms));
const finish = (entry: FileEntry, changes: Partial<FolderSizeTask> = {}) =>
  act(async () =>
    receiveFolderSize({
      id: `task:${entry.path}`,
      paths: [entry.path],
      status: 'completed',
      bytes: 305_000,
      files: 2,
      folders: 1,
      skipped: 0,
      measuredAt: 1,
      ...changes,
    }),
  );
const text = (selector: string) => document.querySelector(selector)?.textContent ?? '';

describe('a folder’s card', () => {
  it('shows its size, count, path, dates and what is inside', async () => {
    const entry = folder();
    listings.set(entry.path, [
      inside(entry, 'b.pdf'),
      inside(entry, '.DS_Store'),
      inside(entry, 'Photos', { kind: 'directory', directory: true, size: 64 }),
    ]);
    render(<FolderCard entry={entry} />);
    // what the listing already said is there at once
    expect(text('.folder-card-size')).toBe('Calculating…');
    expect(text('.folder-card dl')).toContain('Dec 2, 2026 at 9:45 PM');
    expect(text('.folder-card dl')).toContain('Nov 1, 2026 at 9:30 AM');
    expect(screen.getByRole('button', { name: 'Copy path' })).toBeTruthy();
    await settle();
    expect(text('.folder-card-count')).toBe('2 items · 1 hidden');
    const rows = within(screen.getByRole('list', { name: 'What is inside' })).getAllByRole(
      'listitem',
    );
    // folders first, as a folder lists them; a folder in it has no size to show
    expect(rows.map((row) => row.textContent)).toEqual(['Photos', 'b.pdf1.2 KB']);
    expect(start).toHaveBeenCalledExactlyOnceWith([entry.path]);
    await finish(entry, { files: 14, folders: 2 });
    expect(text('.folder-card-size strong')).toBe('305 KB');
    expect(text('.folder-card-count')).toBe('2 items · 1 hidden · 14 files in all');
    expect(screen.queryByRole('button', { name: 'Calculate Size' })).toBeNull();
  });

  it('counts hidden items as the plane it came from shows them', async () => {
    const entry = folder();
    listings.set(entry.path, [inside(entry, 'a.txt'), inside(entry, '.env.sample')]);
    const pane = addPane('/Users/al/Jobs', 'folder', true, { remember: false });
    act(() => updateFolderPresentation('/Users/al/Jobs', { showHidden: true }));
    render(<FolderCard entry={entry} paneID={pane.id} />);
    await settle();
    expect(text('.folder-card-count')).toBe('2 items');
  });

  it('says an empty folder is, and what a server’s limit left uncounted', async () => {
    const entry = folder('viewer-sftp://server01/srv', { created: 0 });
    render(<FolderCard entry={entry} />);
    await settle();
    expect(text('.folder-card-count')).toBe('No items');
    expect(text('.folder-card dl')).not.toContain('Created');
    expect(start).toHaveBeenCalledExactlyOnceWith([entry.path]);
    await finish(entry, { bytes: 3_200_000_000, files: 99_000, folders: 1000, more: true });
    expect(text('.folder-card-size strong')).toBe('More than 3.2 GB');
    expect(text('.folder-card-count')).toBe('No items · more than 99,000 files in all');
  });

  it('says why a folder can not be read', async () => {
    const entry = folder();
    list.mockRejectedValueOnce(Object.assign(new Error('Viewer can’t read this folder.')));
    render(<FolderCard entry={entry} />);
    await settle();
    expect(text('.folder-card-problem')).toBe('Viewer can’t read this folder.');
    expect(text('.folder-card-count')).toBe('');
  });

  it('reads and measures nothing of a folder stepped past, and stops when it goes', async () => {
    const passed = folder();
    const view = render(<FolderCard key={passed.path} entry={passed} />);
    await settle(100);
    const shown = folder();
    view.rerender(<FolderCard key={shown.path} entry={shown} />);
    await settle();
    expect(list.mock.calls).toEqual([[shown.path]]);
    expect(start.mock.calls).toEqual([[[shown.path]]]);
    expect(cancel).not.toHaveBeenCalled();
    view.unmount();
    await settle();
    expect(cancel).toHaveBeenCalledExactlyOnceWith(`task:${shown.path}`);
    await finish(shown, { status: 'cancelled' });
    // seen again, it is measured again, with no word of the calculation left behind
    render(<FolderCard entry={shown} />);
    expect(text('.folder-card-size')).toBe('Calculating…');
    await settle();
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('measures again when something in it changes, with the last size shown meanwhile', async () => {
    const entry = folder();
    render(<FolderCard entry={entry} />);
    await settle();
    await finish(entry);
    act(() => invalidateFolderSizes(entry.path + '/notes.txt'));
    // a folder that changes all the time is not measured at every change
    await settle(1500);
    expect(start).toHaveBeenCalledOnce();
    expect(text('.folder-card-size')).toBe('305 KB');
    await settle(1000);
    expect(start).toHaveBeenCalledTimes(2);
    expect(text('.folder-card-size')).toBe('305 KB');
    await finish(entry, { bytes: 410_000 });
    expect(text('.folder-card-size')).toBe('410 KB');
    await settle(10_000);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('offers the calculation again when it could not be made', async () => {
    const entry = folder();
    start.mockRejectedValueOnce(new Error('Finish or cancel an existing size calculation first.'));
    render(<FolderCard entry={entry} />);
    await settle(5000);
    expect(start).toHaveBeenCalledOnce();
    expect(text('.folder-card-size strong')).toBe("Couldn't calculate the size");
    fireEvent.click(screen.getByRole('button', { name: 'Calculate Size' }));
    await settle();
    await finish(entry, { skipped: 2 });
    expect(text('.folder-card-size')).toBe('305 KB');
    expect(text('.folder-card-count')).toBe('No items · 2 items not readable');
  });

  it('waits for the person to ask for the size of the home folder', async () => {
    const home = folder('/Users', { path: '/Users/al', name: 'al' });
    render(<FolderCard entry={home} />);
    await settle();
    expect(start).not.toHaveBeenCalled();
    expect(text('.folder-card-size strong')).toBe('Size not calculated');
    fireEvent.click(screen.getByRole('button', { name: 'Calculate Size' }));
    await settle();
    expect(start).toHaveBeenCalledExactlyOnceWith(['/Users/al']);
  });

  it.each([
    ['/', true],
    ['/Users', true],
    ['/Users/al', true],
    ['/Users/al/Library', true],
    ['/Volumes/Archive', true],
    ['viewer-sftp://server01/', true],
    ['/Users/al/Jobs', false],
    ['/Users/alina', false],
    ['/Volumes/Archive/2026', false],
    ['viewer-sftp://server01/srv', false],
  ])('measures %s only when asked: %s', (path, asked) => {
    expect(measuredOnRequest(path, '/Users/al')).toBe(asked);
  });
});

describe('Quick Preview over folders', () => {
  const workspace = {
    openPath: vi.fn(async () => {}),
    focusPane: vi.fn(),
  } as unknown as WorkspaceController;
  function Shown() {
    const session = useViewer((state) => state.quickPreview);
    return session && <QuickPreview session={session} />;
  }

  it('shows files and folders of one selection, each in its turn, with the folder for ⌘K', async () => {
    const entry = folder();
    const file = inside(entry, 'plan.pdf');
    const registry = new CommandRegistry();
    render(
      <CommandsContext.Provider value={registry}>
        <WorkspaceContext.Provider value={workspace}>
          <Shown />
        </WorkspaceContext.Provider>
      </CommandsContext.Provider>,
    );
    const origin = { paneID: 'plane', workspaceID: getState().saved.activeWorkspace };
    act(() => previewSelection([entry, file], origin));
    await settle();
    expect(document.querySelector('.folder-card')).toBeTruthy();
    // the title bar names it: the card does not say it again
    expect(text('.folder-card-size')).not.toContain(entry.name);
    expect(screen.getByRole('group', { name: 'Folder' })).toBeTruthy();
    expect(quickPreviewRequest(registry)?.context).toMatchObject({
      paneID: 'plane',
      selection: [entry],
      directory: entry.parent,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Next file' }));
    expect(screen.getByTestId('preview').textContent).toBe(file.path);
    expect(document.querySelector('.folder-card')).toBeNull();
    expect(quickPreviewRequest(registry)).toBeUndefined();
    act(() => quickPreview(null));
  });
});
