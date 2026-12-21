// @vitest-environment jsdom
/**
 * Copy, paste and drag between this Mac and servers, in the window (ADR 0023, package 10): ⌘C,
 * ⌘V and ⌥⌘V on a server plane and in a folder of this Mac, what a drag of a server row carries,
 * and what a drop on either plane starts. Only the person does any of it.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DesktopEvent,
  FileEntry,
  FolderListing,
  FolderPane,
  OperationJob,
} from '../src/domain/contracts';
import type { ClipboardContent } from '../src/domain/files/clipboard';
import type {
  RemoteClipboardReply,
  RemoteClipboardRequest,
  RemoteDragRequest,
} from '../src/domain/remote/clipboard';
import { serverDragFromType, serverDragType } from '../src/domain/remote/clipboard';
import type {
  RemoteConnectionSnapshot,
  RemoteOperationRequest,
} from '../src/domain/remote/contracts';
import { remoteConnection } from '../src/domain/remote/connections';
import type { RemoteConnectionState } from '../src/domain/remote/status';
import type * as WorkspaceModule from '../src/renderer/workspace/context';
import { CommandsContext } from '../src/renderer/commands/context';
import { folderCommands } from '../src/renderer/commands/folder';
import type { FolderActions } from '../src/renderer/commands/folder';
import { windowCommandInvoke } from '../src/renderer/commands/invoke';
import type { CommandContext } from '../src/renderer/commands/registry';
import { CommandRegistry } from '../src/renderer/commands/registry';
import { draggedLoad, endDragged } from '../src/renderer/explorer/dragged';
import { DropHint } from '../src/renderer/explorer/DropHint';
import { rememberDrag, useFileDrop } from '../src/renderer/explorer/file-drop';
import { forgetServerCopy, serverCopy } from '../src/renderer/remote/clipboard';
import { ServerFolder } from '../src/renderer/remote/ServerFolder';
import { startServers } from '../src/renderer/remote/servers';
import {
  activeWorkspace,
  getState,
  initialize,
  navigate,
  report,
} from '../src/renderer/state/store';
import { followPace, jobPace } from '../src/renderer/state/transfer-pace';
import { refreshClipboard } from '../src/renderer/state/ui';
import { dragCard } from '../src/renderer/ui/DragLabel';

vi.mock('../src/renderer/workspace/context', async (original) => ({
  ...(await original<typeof WorkspaceModule>()),
  useWorkspace: () => ({ rootID: () => undefined, open: vi.fn(), focusPane: vi.fn() }),
}));

const root = 'viewer-sftp://server01';
const folder = root + '/srv/site';
const snapshot = (state: RemoteConnectionState): RemoteConnectionSnapshot => ({
  connection: remoteConnection.parse({
    id: 'server01',
    name: 'Build box',
    host: 'build.example.com',
    user: 'al',
  }),
  state,
  attempt: 0,
  since: 0,
  ...(state === 'ready' ? { home: '/home/al' } : {}),
});
const item = (name: string, changes: Partial<FileEntry> = {}): FileEntry => ({
  path: `${folder}/${name}`,
  name,
  parent: folder,
  extension: name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '',
  kind: 'file',
  directory: false,
  size: 1200,
  modified: 0,
  created: 0,
  hidden: false,
  mime: 'application/octet-stream',
  identity: 'sftp.server01:file:' + name,
  ...changes,
});

const listeners = new Set<(event: DesktopEvent) => void>();
let saved: RemoteConnectionSnapshot[] = [];
/** What the desktop holds as copied on a server, as `read` answers. */
let held: string[] | null = null;
/** What this Mac's clipboard holds, as `clipboardRead` answers. */
let copied: ClipboardContent | null = null;
/** Why the desktop refuses the next paste, if it does. */
let refusal: Error | undefined;
const job = '11111111-2222-4333-8444-555555555555';
const remoteClipboard = vi.fn(
  async (request: RemoteClipboardRequest): Promise<RemoteClipboardReply> => {
    if (request.type === 'copy') held = request.sources;
    if (request.type === 'read') return held ? { sources: held } : {};
    if (request.type === 'paste' && refusal) throw refusal;
    if (request.type === 'paste')
      return held || request.destination.startsWith(root) ? { job } : {};
    return {};
  },
);
const remoteDrag = vi.fn(async (_request: RemoteDragRequest) => ({}));
const remoteOperate = vi.fn(async (_request: RemoteOperationRequest) => job);
const clipboardPaste = vi.fn(async () => null);
const clipboardRead = vi.fn(async () => copied);
const fileDropPaths = vi.fn(async (_files: File[]) => ['/Users/al/Projects/notes.txt']);
const viewer = {
  onEvent: (listener: (event: DesktopEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  remote: vi.fn(async () => ({ connections: saved })),
  remoteTrash: vi.fn(async () => ({ listing: { items: [], more: 0 } })),
  remoteOperate,
  remoteClipboard,
  remoteDrag,
  clipboardRead,
  clipboardPaste,
  clipboardWrite: vi.fn(async () => {}),
  fileDropPaths,
  operate: vi.fn(async () => job),
  list: vi.fn(async (location: string): Promise<FolderListing> => ({
    path: location,
    parent: location,
    entries: [item('index.html'), item('www', { kind: 'directory', directory: true, size: 0 })],
  })),
  stat: vi.fn(async (location: string) => item(location)),
  watch: vi.fn(async () => {}),
  unwatch: vi.fn(async () => {}),
  save: vi.fn(async () => {}),
  openSettings: vi.fn(async () => {}),
};

function servers(connections: RemoteConnectionSnapshot[]) {
  saved = connections;
  act(() => {
    for (const listener of listeners) listener({ type: 'remote', connections });
  });
}

function start(serversAvailable = true) {
  initialize({
    home: '/Users/al',
    platform: 'darwin',
    state: null,
    locations: [],
    openPaths: [],
    serversAvailable,
  });
}

/** A server plane in the window, its commands in a registry as the window has them. */
async function mount(state: RemoteConnectionState = 'ready') {
  start();
  const id = getState().activePane;
  navigate(id, folder);
  const registry = new CommandRegistry();
  render(
    <CommandsContext.Provider value={registry}>
      <ServerFolder id={id} />
    </CommandsContext.Provider>,
  );
  servers([snapshot(state)]);
  if (state === 'ready')
    await waitFor(() => expect(screen.queryAllByRole('option')).toHaveLength(2));
  const windowContext = (): CommandContext => ({
    scope: 'window',
    workspaceID: activeWorkspace().id,
    selection: [],
    clipboard: null,
    jobs: [],
  });
  // a key or an Edit menu item, as the window runs it
  const invoke = windowCommandInvoke(registry, windowContext, () => undefined);
  const command = (id: string) =>
    registry.list({ paneID: getState().activePane }).find((entry) => entry.id === id);
  return { id, registry, invoke, command };
}
const row = (name: string) => screen.getByText(name).closest<HTMLElement>('.file-row')!;
const pick = (name: string) => fireEvent.click(row(name));

/** A drag's data as a page sees it: its types, and what a drop may read. */
function transfer(types: string[], data: Record<string, string> = {}) {
  const values = new Map(Object.entries(data));
  return {
    types,
    files: [] as File[],
    dropEffect: 'none',
    effectAllowed: 'all',
    getData: (type: string) => values.get(type) ?? '',
    setData: vi.fn((type: string, value: string) => {
      values.set(type, value);
      types.push(type);
    }),
    setDragImage: vi.fn((picture: Element) => pictures.push(picture.textContent)),
  };
}
/** The name each drag showed under the pointer. */
let pictures: (string | null)[] = [];
/** A drag event the way Chromium sends one, with the keys held. */
function drag(
  element: Element,
  type: string,
  dataTransfer: ReturnType<typeof transfer>,
  keys: { altKey?: boolean; metaKey?: boolean } = {},
) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...keys });
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  act(() => {
    element.dispatchEvent(event);
  });
  return event;
}
const serverItems = (token: string, connection = 'server01') =>
  transfer([serverDragType, serverDragFromType(connection)], { [serverDragType]: token });

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  Object.assign(window, { viewer });
  for (const mock of [remoteClipboard, remoteDrag, remoteOperate, clipboardPaste, clipboardRead])
    mock.mockClear();
  fileDropPaths.mockClear();
  held = null;
  copied = null;
  refusal = undefined;
  saved = [];
  pictures = [];
  forgetServerCopy();
  startServers();
});
afterEach(() => {
  cleanup();
  servers([]);
});

describe('Copy on a server plane', () => {
  it('copies the item under the cursor with ⌘C and the Edit menu’s Copy', async () => {
    const { invoke, command } = await mount();
    expect(command('copy')).toBeUndefined();
    pick('index.html');
    expect(command('copy')).toMatchObject({ label: 'Copy', group: 'Files', shortcut: '⌘C' });
    expect(await invoke('copy')).toBe(true);
    expect(remoteClipboard).toHaveBeenCalledExactlyOnceWith({
      type: 'copy',
      sources: [`${folder}/index.html`],
    });
    expect(serverCopy()).toEqual([`${folder}/index.html`]);
    // the pasteboard has the item’s address now, no file of this Mac
    expect(getState().clipboard).toBeNull();
    expect(getState().notice).toBeNull();
  });

  it('is forgotten once a file of this Mac is copied', async () => {
    const { invoke } = await mount();
    pick('index.html');
    await invoke('copy');
    copied = { paths: ['/Users/al/a.txt'], cut: false };
    held = null;
    await refreshClipboard();
    expect(serverCopy()).toBeNull();
  });
});

describe('Paste on a server plane', () => {
  it('pastes what was copied with ⌘V, and moves it with ⌥⌘V, into the plane’s folder', async () => {
    held = ['viewer-sftp://server01/home/al/notes.txt'];
    const { invoke, command } = await mount();
    // as the window reads the clipboard when it comes to the front
    await act(() => refreshClipboard());
    expect(command('paste')).toMatchObject({ label: 'Paste Here', shortcut: '⌘V' });
    expect(command('paste-move')).toMatchObject({ label: 'Move Copied Items Here' });
    expect(await invoke('paste')).toBe(true);
    expect(remoteClipboard).toHaveBeenLastCalledWith({
      type: 'paste',
      destination: folder,
      move: false,
    });
    expect(await invoke('paste-move')).toBe(true);
    expect(remoteClipboard).toHaveBeenLastCalledWith({
      type: 'paste',
      destination: folder,
      move: true,
    });
    // the moved items are no longer where they were copied
    expect(serverCopy()).toBeNull();
    expect(clipboardPaste).not.toHaveBeenCalled();
  });

  it('uploads files copied on this Mac, and offers a copied picture to say why it can’t', async () => {
    copied = { paths: ['/Users/al/a.txt'], cut: false };
    const { invoke } = await mount();
    expect(await invoke('paste')).toBe(true);
    expect(remoteClipboard).toHaveBeenLastCalledWith({
      type: 'paste',
      destination: folder,
      move: false,
    });
    copied = { paths: [], cut: false, image: true };
    refusal = new Error('A copied picture can’t be pasted on a server.');
    expect(await invoke('paste')).toBe(true);
    expect(getState().notice).toBe('A copied picture can’t be pasted on a server.');
    expect(await invoke('paste-move')).toBe(false);
  });

  it('is not offered with nothing copied, or while the server is not connected', async () => {
    const { command } = await mount();
    expect(command('paste')).toBeUndefined();
    held = ['viewer-sftp://server01/home/al/notes.txt'];
    await act(() => refreshClipboard());
    expect(command('paste')).toBeDefined();
    servers([snapshot('offline')]);
    expect(command('paste')).toBeUndefined();
    expect(command('paste-move')).toBeUndefined();
  });
});

describe('Paste in a folder of this Mac', () => {
  const macContext = (): CommandContext => {
    const pane = activeWorkspace().panes[0] as FolderPane;
    return {
      scope: 'folder',
      workspaceID: activeWorkspace().id,
      paneID: pane.id,
      folder: pane,
      directory: '/Users/al/Projects',
      selection: [],
      clipboard: null,
      jobs: [],
    };
  };
  const definition = (id: string) =>
    folderCommands({} as unknown as FolderActions).find((command) => command.id === id)!;

  it('downloads what was copied on a server, as it was copied last', async () => {
    start();
    held = ['viewer-sftp://server01/home/al/notes.txt'];
    await refreshClipboard();
    const paste = definition('paste');
    expect(paste.when(macContext())).toBe(true);
    await paste.run(macContext());
    expect(remoteClipboard).toHaveBeenLastCalledWith({
      type: 'paste',
      destination: '/Users/al/Projects',
      move: false,
    });
    expect(clipboardPaste).not.toHaveBeenCalled();
    await definition('paste-move').run(macContext());
    expect(remoteClipboard).toHaveBeenLastCalledWith({
      type: 'paste',
      destination: '/Users/al/Projects',
      move: true,
    });
    expect(viewer.operate).not.toHaveBeenCalled();
  });

  it('pastes this Mac’s clipboard once something else was copied after', async () => {
    start();
    held = ['viewer-sftp://server01/home/al/notes.txt'];
    await refreshClipboard();
    // the desktop finds the pasteboard changed since: nothing is held any more
    held = null;
    await definition('paste').run(macContext());
    expect(clipboardPaste).toHaveBeenCalledExactlyOnceWith('/Users/al/Projects');
    expect(serverCopy()).toBeNull();
  });

  it('never asks about servers in a build without them', async () => {
    start(false);
    held = ['viewer-sftp://server01/home/al/notes.txt'];
    await refreshClipboard();
    expect(definition('paste').when(macContext())).toBe(false);
    await definition('paste').run(macContext());
    expect(remoteClipboard).not.toHaveBeenCalled();
    expect(clipboardPaste).toHaveBeenCalledOnce();
  });
});

describe('the keys and File menu items of a folder of this Mac, on a server plane', () => {
  it('duplicates on the server with ⌘D, and asks to move to its Trash with ⌘⌫', async () => {
    const { invoke } = await mount();
    pick('index.html');
    await act(async () => void (await invoke('duplicate')));
    expect(remoteOperate).toHaveBeenCalledExactlyOnceWith({
      type: 'duplicate',
      location: `${folder}/index.html`,
    });
    await act(async () => void (await invoke('trash')));
    expect(screen.getByRole('dialog').textContent).toContain('Move to the Trash on Build box?');
    expect(remoteOperate).toHaveBeenCalledOnce();
  });

  it('never does at an agent’s request, a model’s or a custom action’s', async () => {
    const { invoke } = await mount();
    pick('index.html');
    for (const id of ['duplicate', 'trash']) {
      await act(async () => {
        expect(await invoke(id, true, { id: 'dispatch01' })).toBe(false);
        expect(await invoke(id, true, { modelRequest: true })).toBe(false);
        expect(await invoke(id, true, undefined, 'custom-action')).toBe(false);
      });
    }
    expect(remoteOperate).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('who may copy and paste on a server', () => {
  it('is never an agent, a model’s line or a custom action', async () => {
    held = ['viewer-sftp://server01/home/al/notes.txt'];
    const { id, registry } = await mount();
    pick('index.html');
    for (const extra of [{ modelRequest: true }, { agentDispatchID: 'dispatch-1' }]) {
      for (const command of ['copy', 'paste', 'paste-move'])
        expect(
          await registry.invoke(command, { paneID: id, scope: 'window', context: extra }),
          command,
        ).toBe(false);
    }
    await expect(
      registry.invoke('copy', { paneID: id, context: { invocation: 'custom-action' } }),
    ).rejects.toThrow('This action cannot run from a custom action. Choose it directly.');
    expect(remoteClipboard).not.toHaveBeenCalled();
    // nor does a folder of this Mac paste the server's items for them
    const pane = activeWorkspace().panes.find((item) => item.id !== id);
    const paste = folderCommands({} as unknown as FolderActions).find(
      (command) => command.id === 'paste',
    )!;
    await refreshClipboard();
    const mac = {
      scope: 'folder',
      workspaceID: activeWorkspace().id,
      paneID: pane?.id,
      folder: { type: 'folder', path: '/Users/al' },
      directory: '/Users/al',
      selection: [],
      clipboard: null,
      jobs: [],
    } as unknown as CommandContext;
    expect(paste.when(mac)).toBe(true);
    for (const extra of [
      { modelRequest: true },
      { agentDispatchID: 'dispatch-1' },
      { invocation: 'custom-action' as const },
    ])
      expect(paste.when({ ...mac, ...extra })).toBe(false);
  });
});

describe('a drag of a server row', () => {
  it('carries a token and the server, holds the item in the desktop, and ends', async () => {
    await mount();
    const data = transfer([]);
    drag(row('index.html'), 'dragstart', data);
    const token = data.getData(serverDragType);
    expect(token).toMatch(/^[0-9a-f-]{36}$/);
    expect(data.types).toEqual([serverDragType, serverDragFromType('server01')]);
    // nothing a text field or another app would take for the item
    expect(data.getData('text/plain')).toBe('');
    expect(data.effectAllowed).toBe('copyMove');
    // its name under the pointer, taken off the page once the drag has its picture
    expect(pictures).toEqual(['index.html']);
    expect(document.querySelector('.drag-label')).not.toBeNull();
    await waitFor(() => expect(document.querySelector('.drag-label')).toBeNull());
    expect(remoteDrag).toHaveBeenCalledExactlyOnceWith({
      type: 'start',
      token,
      sources: [`${folder}/index.html`],
    });
    drag(row('index.html'), 'dragend', data);
    expect(remoteDrag).toHaveBeenLastCalledWith({ type: 'end', token });
  });

  it('moves into a folder of its server, or copies with ⌥', async () => {
    await mount();
    const target = row('www');
    const over = drag(target, 'dragover', serverItems('token-1'));
    expect(over.defaultPrevented).toBe(true);
    expect((over as unknown as { dataTransfer: DataTransfer }).dataTransfer.dropEffect).toBe(
      'move',
    );
    expect(target.classList.contains('is-drop-target')).toBe(true);
    const copying = serverItems('token-1');
    drag(target, 'dragover', copying, { altKey: true });
    expect(copying.dropEffect).toBe('copy');
    drag(target, 'drop', serverItems('token-1'));
    await waitFor(() =>
      expect(remoteDrag).toHaveBeenCalledWith({
        type: 'drop',
        token: 'token-1',
        destination: `${folder}/www`,
        move: true,
      }),
    );
    expect(target.classList.contains('is-drop-target')).toBe(false);
  });

  it('copies from another server into the plane’s folder', async () => {
    await mount();
    const plane = document.querySelector('.server-folder .folder-content')!;
    const data = serverItems('token-2', 'server02');
    drag(plane, 'dragover', data);
    expect(data.dropEffect).toBe('copy');
    drag(plane, 'drop', serverItems('token-2', 'server02'));
    await waitFor(() =>
      expect(remoteDrag).toHaveBeenCalledWith({
        type: 'drop',
        token: 'token-2',
        destination: folder,
        move: false,
      }),
    );
  });
});

describe('what a drag says at the pointer', () => {
  const hint = () => {
    const element = document.querySelector<HTMLElement>('.drop-hint');
    return element && [element.dataset.effect, element.textContent];
  };
  /** Files as the system's own drag shows them to a page: how many, and nothing of them. */
  const files = (count: number) => {
    const data = transfer(['Files']);
    return Object.assign(data, { items: Array.from({ length: count }, () => ({ kind: 'file' })) });
  };
  const local = (name: string, changes: Partial<FileEntry> = {}) =>
    ({ ...item(name), path: '/Users/al/' + name, parent: '/Users/al', ...changes }) as FileEntry;
  afterEach(() => endDragged());

  it('names the folder and what the keys make of the drop', async () => {
    await mount();
    render(<DropHint />);
    drag(row('index.html'), 'dragstart', transfer([]));
    const target = row('www');
    drag(target, 'dragover', serverItems('token-5'));
    expect(hint()).toEqual(['move', 'Move to www']);
    drag(target, 'dragover', serverItems('token-5'), { altKey: true });
    expect(hint()).toEqual(['copy', 'Copy to www']);
    const plane = document.querySelector('.server-folder .folder-content')!;
    drag(plane, 'dragover', serverItems('token-5'), { altKey: true });
    expect(hint()).toEqual(['copy', 'Duplicate in site']);
    drag(target, 'dragover', serverItems('token-5'));
    drag(target, 'drop', serverItems('token-5'));
    expect(hint()).toBeNull();
  });

  it('says why a folder does not take what is dragged, once it has been elsewhere', async () => {
    await mount();
    render(<DropHint />);
    const plane = document.querySelector('.server-folder .folder-content')!;
    const target = row('www');
    const file = row('index.html');
    const over = (element: Element, keys = {}) => {
      const data = serverItems('token-8');
      drag(element, 'dragover', data, keys);
      return [hint(), data.dropEffect, element.classList.contains('is-drop-target')];
    };
    // picked up in its folder: not worth a word yet
    drag(file, 'dragstart', transfer([]));
    expect(over(plane)).toEqual([null, 'none', false]);
    expect(over(target)).toEqual([['move', 'Move to www'], 'move', true]);
    expect(over(plane)).toEqual([['none', 'Already in site'], 'none', false]);
    expect(over(plane, { altKey: true })[0]).toEqual(['copy', 'Duplicate in site']);
    // into another plane that shows the same folder: it left this one on the way
    drag(file, 'dragstart', transfer([]));
    over(plane);
    drag(plane, 'dragleave', serverItems('token-8'));
    expect(hint()).toBeNull();
    expect(over(plane)[0]).toEqual(['none', 'Already in site']);
    // a folder begins over itself, and goes into itself by no key
    drag(target, 'dragstart', transfer([]));
    expect(over(target)).toEqual([null, 'none', false]);
    over(plane);
    const refused = [['none', 'A folder cannot go inside itself'], 'none', false];
    expect(over(target)).toEqual(refused);
    expect(over(target, { altKey: true })).toEqual(refused);
  });

  it('takes what the last drop could not do off the window at the next one', async () => {
    await mount();
    const refusal = new Error('A folder cannot go inside itself.');
    remoteDrag.mockRejectedValueOnce(refusal);
    drag(row('www'), 'drop', serverItems('token-9'));
    await waitFor(() => expect(getState().notice).toBe(refusal.message));
    drag(row('www'), 'drop', serverItems('token-10'));
    expect(getState().notice).toBeNull();
    // what something else said stays
    act(() => report(new Error('The server closed the connection.')));
    drag(row('www'), 'drop', serverItems('token-11'));
    expect(getState().notice).toBe('The server closed the connection.');
  });

  it('sinks into the folder that took the items, with another plane open beside it', async () => {
    const animate = vi.fn(() => ({ finished: new Promise(() => {}) }));
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    Element.prototype.animate = animate as unknown as Element['animate'];
    try {
      await mount();
      render(<DropHint />);
      // the other plane hears of every drop in the window before the one that takes it
      renderHook(() => useFileDrop(() => '/Users/al/Projects'));
      drag(row('www'), 'dragover', serverItems('token-7'));
      drag(row('www'), 'drop', serverItems('token-7'));
      const landing = document.querySelector('.drop-hint.is-landing');
      expect(landing?.textContent).toBe('Move to www');
      expect(animate.mock.contexts).toEqual([landing, row('www')]);
      landing?.remove();
    } finally {
      delete (Element.prototype as Partial<Element>).animate;
      vi.unstubAllGlobals();
    }
  });

  it('says which server, for items from somewhere else', async () => {
    await mount();
    render(<DropHint />);
    drag(row('www'), 'dragover', serverItems('token-6', 'server02'));
    expect(hint()).toEqual(['copy', 'Copy to www on Build box']);
  });

  it('leaves the count and the size to the card, and trusts no size of another drag', async () => {
    await mount();
    render(<DropHint />);
    rememberDrag([local('a.mov', { size: 900_000_000 }), local('b.mov', { size: 500_000_000 })]);
    drag(row('www'), 'dragover', files(2));
    expect(hint()).toEqual(['copy', 'Copy to www on Build box']);
    expect(draggedLoad(2)).toMatchObject({ items: 2, bytes: 1_400_000_000 });
    // three files are not the two this window dragged
    expect(draggedLoad(3)).toEqual({ items: 3, bytes: 0, unmeasured: 3 });
    // the drag ended outside Viewer: the pointer moves here again with no button held
    window.dispatchEvent(new MouseEvent('pointermove', { buttons: 1 }));
    expect(draggedLoad(2)?.bytes).toBe(1_400_000_000);
    window.dispatchEvent(new MouseEvent('pointermove'));
    expect(draggedLoad(2)?.bytes).toBe(0);
  });

  it('adds the time once a job has gone the same way', async () => {
    await mount();
    render(<DropHint />);
    const upload = (changes: Partial<OperationJob>) =>
      ({
        id: 'upload',
        kind: 'copy',
        status: 'running',
        sources: ['/Users/al/a.mov'],
        destination: folder,
        itemsDone: 0,
        itemsTotal: 1,
        bytesDone: 0,
        bytesTotal: 100_000_000,
        ...changes,
      }) as OperationJob;
    followPace(upload({}), 0);
    followPace(upload({ bytesDone: 50_000_000 }), 5_000);
    expect(jobPace(upload({ bytesDone: 50_000_000 }), 5_000)).toEqual({
      speed: 10_000_000,
      secondsLeft: 5,
    });
    followPace(upload({ status: 'completed', bytesDone: 100_000_000, itemsDone: 1 }), 10_000);
    rememberDrag([local('a.mov', { size: 900_000_000 }), local('b.mov', { size: 500_000_000 })]);
    drag(row('www'), 'dragover', files(2));
    expect(hint()?.[1]).toBe('Copy to www on Build boxAbout 2 minutes');
  });

  it('shows a name for one item and a pile for several', () => {
    const one = local('a.mov', { size: 900 });
    expect(dragCard([one])).toMatchObject({ title: 'a.mov', detail: undefined, pile: false });
    expect(dragCard([one, local('b.mov', { size: 500_000 }), local('c.txt')])).toMatchObject({
      family: 'file',
      detail: 'a.mov and 2 more',
      pile: true,
    });
    const shoot = local('Shoot', { directory: true, kind: 'directory', size: 0 });
    // nobody measured the folder: the size is the least it can be
    expect(dragCard([local('b.mov', { size: 500_000 }), shoot]).title).toBe(
      '2 items · at least 500 KB',
    );
  });
});

describe('a drop of files of this Mac on a server plane', () => {
  it('uploads them, from a plane of Viewer or from Finder, and moves them with ⌘', async () => {
    await mount();
    const target = row('www');
    const files = transfer(['Files']);
    drag(target, 'dragover', files);
    expect(files.dropEffect).toBe('copy');
    drag(target, 'drop', transfer(['Files']));
    await waitFor(() =>
      expect(remoteOperate).toHaveBeenCalledWith({
        type: 'copy',
        sources: ['/Users/al/Projects/notes.txt'],
        destination: `${folder}/www`,
      }),
    );
    const viewerDrag = transfer(['application/x-viewer-files'], {
      'application/x-viewer-files': JSON.stringify(['/Users/al/Projects/www']),
    });
    drag(document.querySelector('.server-folder .folder-content')!, 'drop', viewerDrag, {
      metaKey: true,
    });
    await waitFor(() =>
      expect(remoteOperate).toHaveBeenLastCalledWith({
        type: 'move',
        sources: ['/Users/al/Projects/www'],
        destination: folder,
      }),
    );
  });

  it('takes nothing while the server is not connected', async () => {
    await mount('offline');
    const plane = document.querySelector('.server-folder .folder-content')!;
    const files = transfer(['Files']);
    const over = drag(plane, 'dragover', files);
    expect(over.defaultPrevented).toBe(false);
    drag(plane, 'drop', transfer(['Files']));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(remoteOperate).not.toHaveBeenCalled();
    expect(fileDropPaths).not.toHaveBeenCalled();
  });
});

describe('a drop of server items on a plane of this Mac', () => {
  /** The drop on a folder of this Mac, as its plane has it. */
  function macDrop() {
    const { result } = renderHook(() => useFileDrop(() => '/Users/al/Projects'));
    const event = (data: ReturnType<typeof transfer>, keys: { metaKey?: boolean } = {}) => {
      const element = document.createElement('div');
      document.body.append(element);
      return {
        dataTransfer: data,
        currentTarget: element,
        target: element,
        altKey: false,
        metaKey: !!keys.metaKey,
        clientX: 1,
        clientY: 1,
        preventDefault: vi.fn(),
        stopPropagation: () => {},
      };
    };
    return { result, event };
  }

  it('downloads them, and moves them with ⌘', async () => {
    start();
    const { result, event } = macDrop();
    const over = event(serverItems('token-3'));
    result.current.onDragOver(over as never);
    expect(over.dataTransfer.dropEffect).toBe('copy');
    const moving = event(serverItems('token-3'), { metaKey: true });
    result.current.onDragOver(moving as never);
    expect(moving.dataTransfer.dropEffect).toBe('move');
    await act(() => result.current.onDrop(event(serverItems('token-3')) as never));
    expect(remoteDrag).toHaveBeenCalledExactlyOnceWith({
      type: 'drop',
      token: 'token-3',
      destination: '/Users/al/Projects',
      move: false,
    });
    expect(viewer.operate).not.toHaveBeenCalled();
    expect(fileDropPaths).not.toHaveBeenCalled();
  });

  it('is not taken by its own folder, when the drag is surely the one Viewer started', () => {
    start();
    render(<DropHint />);
    const { result, event } = macDrop();
    const over = (types: string[]) => {
      const moved = event(transfer(types));
      act(() => result.current.onDragOver(moved as never));
      return [document.querySelector('.drop-hint')?.textContent, moved.dataTransfer.dropEffect];
    };
    const mine = {
      ...item('a.txt'),
      path: '/Users/al/Projects/a.txt',
      parent: '/Users/al/Projects',
    };
    rememberDrag([mine as FileEntry]);
    expect(over(['Files'])).toEqual([undefined, 'none']);
    act(() => result.current.onDragLeave({ target: document.body } as never));
    expect(over(['Files'])).toEqual(['Already in Projects', 'none']);
    // long unseen, it may be another app's drag by now: the folder takes that
    const now = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 5000);
    expect(over(['Files'])[1]).toBe('copy');
    now.mockRestore();
    endDragged();
  });

  it('is not taken in a build without servers', async () => {
    start(false);
    const { result, event } = macDrop();
    const over = event(serverItems('token-4'));
    result.current.onDragOver(over as never);
    expect(over.preventDefault).not.toHaveBeenCalled();
    await act(() => result.current.onDrop(event(serverItems('token-4')) as never));
    expect(remoteDrag).not.toHaveBeenCalled();
    expect(viewer.operate).not.toHaveBeenCalled();
  });
});
