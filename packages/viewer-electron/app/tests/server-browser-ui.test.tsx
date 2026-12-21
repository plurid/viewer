// @vitest-environment jsdom
/**
 * A server's folder in the regular files plane (ADR 0023): its items are selected, opened, arranged
 * and changed several at a time as those of this Mac are, by the same keys, and the plane keeps its
 * own view of them.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DesktopEvent,
  FileEntry,
  FolderListing,
  FolderPane,
  OperationJob,
} from '../src/domain/contracts';
import { stateSchema } from '../src/desktop/persistence/storage';
import type {
  RemoteConnectionSnapshot,
  RemoteInformation,
  RemoteOperationRequest,
} from '../src/domain/remote/contracts';
import { remoteConnection } from '../src/domain/remote/connections';
import type * as WorkspaceModule from '../src/renderer/workspace/context';
import { CommandsContext } from '../src/renderer/commands/context';
import { CommandRegistry } from '../src/renderer/commands/registry';
import { ServerFolder } from '../src/renderer/remote/ServerFolder';
import { permissionText } from '../src/renderer/remote/ServerInformation';
import { ServerItemPreview } from '../src/renderer/remote/ServerItemPreview';
import { startServers } from '../src/renderer/remote/servers';
import { receiveJob } from '../src/renderer/state/jobs';
import { activeWorkspace, getState, initialize, navigate } from '../src/renderer/state/store';
import { stubListLayout } from './support/list-layout';

const open = vi.fn(async () => {});
vi.mock('../src/renderer/workspace/context', async (original) => ({
  ...(await original<typeof WorkspaceModule>()),
  useWorkspace: () => ({ rootID: () => undefined, open, focusPane: vi.fn() }),
}));

const root = 'viewer-sftp://server01';
const folder = root + '/srv/site';
const snapshot = (
  state: RemoteConnectionSnapshot['state'] = 'ready',
): RemoteConnectionSnapshot => ({
  connection: remoteConnection.parse({
    id: 'server01',
    name: 'Build box',
    host: 'build.example.com',
    user: 'al',
  }),
  state,
  attempt: 0,
  since: 0,
});
const item = (name: string, changes: Partial<FileEntry> = {}): FileEntry => {
  const path = `${folder}/${name}`;
  const base = path.slice(path.lastIndexOf('/') + 1);
  return {
    path,
    name: base,
    parent: path.slice(0, path.lastIndexOf('/')),
    extension: base.includes('.') ? base.slice(base.lastIndexOf('.') + 1) : '',
    kind: 'file',
    directory: false,
    size: 1200,
    modified: 0,
    created: 0,
    hidden: false,
    mime: 'application/octet-stream',
    identity: 'sftp.server01:file:' + name,
    ...changes,
  };
};
const directory = (name: string) =>
  item(name, { kind: 'directory', directory: true, size: 0, extension: '' });

const jobID = '11111111-2222-4333-8444-555555555555';
const listeners = new Set<(event: DesktopEvent) => void>();
const listings = new Map<string, FileEntry[]>();
let saved: RemoteConnectionSnapshot[] = [];
const remoteOperate = vi.fn(async (_request: RemoteOperationRequest) => jobID);
const remoteClipboard = vi.fn(async (_request: unknown) => ({}));
const remoteDrag = vi.fn(async (_request: unknown) => ({}));
const remoteInformation = vi.fn(
  async ({ location }: { location: string }): Promise<RemoteInformation> => ({
    entry: item(location.slice(folder.length + 1)),
    permissions: 0o754,
    owner: 1000,
    group: 100,
  }),
);
const resource = vi.fn((_path: string, _requestID?: string) => new Promise<never>(() => {}));
const settingsPatch = vi.fn(async () => {});
const viewer = {
  onEvent: (listener: (event: DesktopEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  remote: vi.fn(async () => ({ connections: saved })),
  remoteOperate,
  remoteClipboard,
  remoteDrag,
  remoteInformation,
  resource,
  settingsPatch,
  clipboardRead: vi.fn(async () => null),
  release: vi.fn(async () => {}),
  list: vi.fn(async (location: string): Promise<FolderListing> => ({
    path: location,
    parent: location.slice(0, location.lastIndexOf('/')),
    entries: listings.get(location) ?? [],
  })),
  stat: vi.fn(async (location: string) => item(location)),
  watch: vi.fn(async () => {}),
  unwatch: vi.fn(async () => {}),
  save: vi.fn(async () => {}),
};

function servers(connections: RemoteConnectionSnapshot[]) {
  saved = connections;
  act(() => {
    for (const listener of listeners) listener({ type: 'remote', connections });
  });
}
/** The desktop's word of a job over the items the plane lists from now on. */
function report(job: Partial<OperationJob>, entries: FileEntry[]) {
  listings.set(folder, entries);
  act(() =>
    receiveJob({
      id: jobID,
      revision: 3,
      kind: 'duplicate',
      status: 'completed',
      sources: [],
      bytesDone: 0,
      bytesTotal: 0,
      itemsDone: 1,
      itemsTotal: 1,
      completed: [],
      errors: [],
      errorCount: 0,
      undoable: true,
      historyOrder: 1,
      ...job,
    }),
  );
}
const made = (source: string, destination: string) => ({
  source: `${folder}/${source}`,
  destination: `${folder}/${destination}`,
});

async function mount() {
  initialize({
    home: '/Users/al',
    platform: 'darwin',
    state: null,
    locations: [],
    openPaths: [],
    serversAvailable: true,
  });
  const id = getState().activePane;
  navigate(id, folder);
  const registry = new CommandRegistry();
  render(
    <CommandsContext.Provider value={registry}>
      <ServerFolder id={id} />
    </CommandsContext.Provider>,
  );
  servers([snapshot()]);
  await waitFor(() => expect(options()).toHaveLength(listings.get(folder)!.length));
  const command = (name: string) =>
    registry.list({ paneID: id }).find((entry) => entry.id === name);
  return {
    id,
    command,
    run: (name: string) => act(() => registry.run(command(name)!)),
    pane: () => activeWorkspace().panes.find((entry) => entry.id === id) as FolderPane,
  };
}
const options = () => screen.queryAllByRole('option');
const row = (name: string) =>
  screen.getByText(name, { selector: '.filename, .filename *' }).closest<HTMLElement>('.file-row')!;
const pick = (name: string, held: { metaKey?: boolean; shiftKey?: boolean } = {}) =>
  fireEvent.click(row(name), held);
const chosen = () =>
  options()
    .filter((option) => option.getAttribute('aria-selected') === 'true')
    .map((option) => option.querySelector('.filename')?.textContent);
const surface = () => document.querySelector<HTMLElement>('.server-folder')!;
const status = () => document.querySelector('.folder-status')?.textContent;
const at = (...names: string[]) => names.map((name) => `${folder}/${name}`);

beforeEach(() => {
  stubListLayout();
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  Object.assign(window, { viewer });
  listings.clear();
  listings.set(folder, [
    directory('assets'),
    directory('logs'),
    item('a.txt', { size: 100 }),
    item('b.txt', { size: 200 }),
    item('c.md', { size: 300 }),
  ]);
  listings.set(folder + '/assets', [item('assets/hero.png'), item('assets/site.css')]);
  saved = [];
  startServers();
});
afterEach(() => {
  cleanup();
  servers([]);
});

describe('several items of a server’s folder', () => {
  it('are chosen by ⌘-click, ⇧-click, ⇧ with the arrows and ⌘A, and counted below', async () => {
    const { run } = await mount();
    expect(status()).toBe('5 items');
    pick('a.txt');
    pick('c.md', { metaKey: true });
    expect(chosen()).toEqual(['a.txt', 'c.md']);
    expect(status()).toContain('5 items · 2 selected');
    expect(status()).toContain('400 B');
    pick('logs');
    pick('b.txt', { shiftKey: true });
    expect(chosen()).toEqual(['logs', 'a.txt', 'b.txt']);
    fireEvent.keyDown(surface(), { key: 'ArrowDown', shiftKey: true });
    expect(chosen()).toEqual(['logs', 'a.txt', 'b.txt', 'c.md']);
    await run('select-all');
    expect(chosen()).toHaveLength(5);
    await run('invert-selection');
    expect(chosen()).toEqual([]);
  });

  it('go to the server’s Trash as one job, after one question', async () => {
    const { run } = await mount();
    pick('assets');
    pick('a.txt', { metaKey: true });
    await run('server-trash');
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain(
      '2 items will be moved to the Trash of your account on Build box, with everything in the folders.',
    );
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Move to Trash' }));
    });
    expect(remoteOperate).toHaveBeenCalledExactlyOnceWith({
      type: 'trash',
      locations: at('assets', 'a.txt'),
    });
    report(
      {
        kind: 'trash',
        sources: at('assets', 'a.txt'),
        completed: at('assets', 'a.txt').map((source) => ({ source })),
      },
      [directory('logs'), item('b.txt'), item('c.md')],
    );
    expect(screen.getByRole('status').textContent).toContain(
      '2 items are in the Trash on Build box.',
    );
  });

  it('are copied, duplicated and dragged together, in the order they are listed', async () => {
    const { run } = await mount();
    pick('a.txt');
    pick('b.txt', { metaKey: true });
    await run('copy');
    expect(remoteClipboard).toHaveBeenCalledWith({ type: 'copy', sources: at('a.txt', 'b.txt') });
    const data = { types: [] as string[], setData: vi.fn(), setDragImage: vi.fn() };
    fireEvent.dragStart(row('b.txt'), { dataTransfer: data });
    expect(remoteDrag).toHaveBeenCalledWith({
      type: 'start',
      token: expect.any(String),
      sources: at('a.txt', 'b.txt'),
    });
    fireEvent.dragEnd(row('b.txt'));
    expect(remoteDrag).toHaveBeenLastCalledWith({ type: 'end', token: expect.any(String) });
    await run('server-duplicate');
    expect(remoteOperate).toHaveBeenCalledWith({
      type: 'duplicate',
      locations: at('a.txt', 'b.txt'),
    });
    // the copies are chosen once the server has made them
    report({ completed: [made('a.txt', 'a copy.txt'), made('b.txt', 'b copy.txt')] }, [
      ...listings.get(folder)!,
      item('a copy.txt'),
      item('b copy.txt'),
    ]);
    await waitFor(() => expect(chosen()).toEqual(['a copy.txt', 'b copy.txt']));
  });

  it('that a filter hides are not acted on', async () => {
    const { run, command } = await mount();
    pick('a.txt');
    pick('c.md', { metaKey: true });
    await run('server-search');
    fireEvent.change(screen.getByRole('textbox', { name: 'Find files' }), {
      target: { value: 'c.md' },
    });
    await waitFor(() => expect(options()).toHaveLength(1));
    const data = { types: [] as string[], setData: vi.fn(), setDragImage: vi.fn() };
    fireEvent.dragStart(row('c.md'), { dataTransfer: data });
    expect(remoteDrag).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'start', sources: at('c.md') }),
    );
    fireEvent.dragEnd(row('c.md'));
    await run('server-duplicate');
    expect(remoteOperate).toHaveBeenLastCalledWith({ type: 'duplicate', locations: at('c.md') });
    servers([snapshot('offline')]);
    expect(command('server-duplicate')).toBeUndefined();
    expect(command('copy')).toBeUndefined();
  });

  it('ends a drag whose row went away, once the pointer moves with no button held', async () => {
    await mount();
    const data = { types: [] as string[], setData: vi.fn(), setDragImage: vi.fn() };
    fireEvent.dragStart(row('a.txt'), { dataTransfer: data });
    remoteDrag.mockClear();
    fireEvent(window, new MouseEvent('pointermove', { buttons: 1 }));
    expect(remoteDrag).not.toHaveBeenCalled();
    fireEvent(window, new MouseEvent('pointermove', { buttons: 0 }));
    expect(remoteDrag).toHaveBeenCalledExactlyOnceWith({ type: 'end', token: expect.any(String) });
  });
});

describe('the keys of a server’s folder', () => {
  it('rename with Return and open with ⌘↓, as on this Mac', async () => {
    const { pane } = await mount();
    pick('assets');
    fireEvent.keyDown(surface(), { key: 'Enter' });
    await waitFor(() =>
      expect(screen.getByRole('dialog').textContent).toContain('Rename “assets”'),
    );
    expect(pane().path).toBe(folder);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(surface(), { key: 'ArrowDown', metaKey: true });
    await waitFor(() => expect(pane().path).toBe(folder + '/assets'));
  });

  it('open a folder in its place with → and close it with ←', async () => {
    await mount();
    pick('assets');
    fireEvent.keyDown(surface(), { key: 'ArrowRight' });
    await waitFor(() => expect(options()).toHaveLength(7));
    pick('site.css');
    expect(status()).toContain('1 selected');
    fireEvent.keyDown(surface(), { key: 'ArrowLeft' });
    expect(chosen()).toEqual(['assets']);
    fireEvent.keyDown(surface(), { key: 'ArrowLeft' });
    await waitFor(() => expect(options()).toHaveLength(5));
  });

  it('show a file with Space, and nothing for a folder', async () => {
    await mount();
    pick('assets');
    fireEvent.keyDown(surface(), { key: ' ' });
    await act(async () => {});
    expect(getState().quickPreview).toBeNull();
    pick('a.txt');
    fireEvent.keyDown(surface(), { key: ' ' });
    await waitFor(() => expect(getState().quickPreview?.paths).toEqual(at('a.txt')));
  });
});

describe('New Folder on a server', () => {
  it('makes it in the folder shown, and selects it once it is there', async () => {
    const { run, command } = await mount();
    pick('a.txt');
    expect(command('server-new-folder')).toMatchObject({ label: 'New Folder…', shortcut: '⇧⌘N' });
    await run('server-new-folder');
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('New Folder on Build box');
    const field = within(dialog).getByRole<HTMLInputElement>('textbox');
    expect(field.value).toBe('untitled folder');
    fireEvent.change(field, { target: { value: 'a/b' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    });
    expect(remoteOperate).not.toHaveBeenCalled();
    expect(dialog.textContent).toContain('Enter a name the server can use');
    fireEvent.change(field, { target: { value: 'Drafts' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    });
    expect(remoteOperate).toHaveBeenCalledWith({
      type: 'create-folder',
      location: folder,
      name: 'Drafts',
    });
    report({ kind: 'mkdir', completed: [made('Drafts', 'Drafts')] }, [
      ...listings.get(folder)!,
      directory('Drafts'),
    ]);
    await waitFor(() => expect(chosen()).toEqual(['Drafts']));
  });

  it('leaves the selection alone when the person has chosen something else meanwhile', async () => {
    const { run } = await mount();
    pick('a.txt');
    await run('server-duplicate');
    pick('c.md');
    report({ completed: [made('a.txt', 'a copy.txt')] }, [
      ...listings.get(folder)!,
      item('a copy.txt'),
    ]);
    await act(async () => {});
    expect(chosen()).toEqual(['c.md']);
  });
});

describe('Get Info on a server', () => {
  it('shows what the server says of one item, and changes nothing', async () => {
    const { run, command } = await mount();
    pick('a.txt');
    pick('b.txt', { metaKey: true });
    expect(command('info')).toBeUndefined();
    pick('a.txt');
    await run('info');
    const dialog = screen.getByRole('dialog');
    await waitFor(() => expect(dialog.textContent).toContain('rwxr-xr-- (754)'));
    expect(dialog.textContent).toContain('al@build.example.com:/srv/site/a.txt');
    expect(dialog.textContent).toContain('Account number 1000');
    expect(within(dialog).queryByRole('textbox')).toBeNull();
  });

  it('says why when the server can not answer', async () => {
    remoteInformation.mockRejectedValueOnce(new Error('Connect to this server first.'));
    const { run } = await mount();
    pick('a.txt');
    await run('info');
    expect((await screen.findByRole('alert')).textContent).toBe('Connect to this server first.');
  });

  it('writes permission bits as a terminal does', () => {
    expect(permissionText(0o644)).toBe('rw-r--r-- (644)');
    expect(permissionText(0o1777)).toBe('rwxrwxrwx (1777)');
    expect(permissionText(0)).toBe('--------- (000)');
  });
});

describe('the view of a server’s folder', () => {
  it('is the plane’s own: its columns and grouping are no folder settings of this Mac', async () => {
    const { run, pane, command } = await mount();
    await run('group.kind');
    await waitFor(() => expect(document.querySelectorAll('.file-group-label').length).toBe(3));
    await run('column.kind');
    await run('column.extension');
    expect(pane().view).toMatchObject({
      group: 'kind',
      list: { visible: { kind: false, extension: true } },
    });
    expect(screen.queryByRole('columnheader', { name: /Kind/ })).toBeNull();
    expect(getState().settings.settings.folders).toEqual({});
    expect(settingsPatch).not.toHaveBeenCalled();
    // it goes along to the next folder there
    act(() => navigate(pane().id, folder + '/assets'));
    expect(pane().view?.group).toBe('kind');
    await waitFor(() => expect(command('reset-folder-view')).toBeDefined());
    await run('reset-folder-view');
    expect(pane().view).toBeUndefined();
  });

  it('is saved with the plane, and one that can not be read leaves the plane its defaults', async () => {
    const { run, pane } = await mount();
    await run('group.modified');
    const read = (view: unknown) => {
      const state = structuredClone(getState().saved) as { workspaces: { panes: unknown[] }[] };
      state.workspaces[0]!.panes = [{ ...pane(), view }];
      return stateSchema.parse(state).workspaces[0]!.panes[0] as FolderPane;
    };
    expect(read(pane().view).view).toMatchObject({ group: 'modified' });
    expect(read({ group: 'sideways' }).view).toBeUndefined();
    expect(read({ group: 'sideways' }).path).toBe(folder);
  });

  it('opens folders in columns, and acts in the column that is open', async () => {
    const { run, pane } = await mount();
    await run('view-columns');
    // its parents' listings name nothing, as a server's can for a folder mounted on demand
    await waitFor(() => expect(viewer.list).toHaveBeenCalledWith(root + '/'));
    const cell = (name: string) =>
      document.querySelector<HTMLElement>(`[data-file-path="${folder}/${name}"]`)!;
    await waitFor(() => expect(cell('assets')).toBeTruthy());
    fireEvent.click(cell('assets'));
    await waitFor(() => expect(cell('assets/site.css')).toBeTruthy());
    expect(pane().path).toBe(folder);
    fireEvent.click(cell('assets/site.css'));
    await run('server-new-folder');
    const dialog = screen.getByRole('dialog');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    });
    expect(remoteOperate).toHaveBeenLastCalledWith({
      type: 'create-folder',
      location: folder + '/assets',
      name: 'untitled folder',
    });
    await run('server-duplicate');
    expect(remoteOperate).toHaveBeenLastCalledWith({
      type: 'duplicate',
      locations: at('assets/site.css'),
    });
  });
});

describe('a server file’s preview beside its folder', () => {
  const preview = (bytes: number, quick = false) =>
    render(
      <ServerItemPreview path={at('a.txt')[0]!} bytes={bytes} quick={quick} active interactive />,
    );
  beforeEach(() => servers([snapshot()]));

  it('is read once the selection rests on the file', async () => {
    vi.useFakeTimers();
    try {
      const { unmount } = preview(1200);
      act(() => void vi.advanceTimersByTime(200));
      expect(resource).not.toHaveBeenCalled();
      unmount();
      act(() => void vi.advanceTimersByTime(1000));
      expect(resource).not.toHaveBeenCalled();
      preview(1200);
      act(() => void vi.advanceTimersByTime(400));
      expect(resource).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits to be asked for a large file, and reads any at once for Quick Preview', async () => {
    const { unmount } = preview(80 * 1024 * 1024);
    expect(screen.getByText(/This file is 83\.9 MB on the server/)).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(resource).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Show Preview' }));
    await waitFor(() => expect(resource).toHaveBeenCalledOnce());
    unmount();
    resource.mockClear();
    preview(80 * 1024 * 1024, true);
    await waitFor(() => expect(resource).toHaveBeenCalledOnce());
  });
});
