// @vitest-environment jsdom
import { temporalIdentity } from '@/domain/files/item-identity';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { EditorView } from '@codemirror/view';
import { undo } from '@codemirror/commands';
import type { DesktopEvent, DiffPane as DiffRecord, Resource } from '@/domain/contracts';
import DiffPlane from '@/renderer/diff/DiffPlane';
import { placeIn } from '@/renderer/diff/editor-place';
import { comparisonRefresh } from '@/renderer/diff/open-comparisons';
import { activeWorkspace, initialize, receiveFileChanges, useViewer } from '@/renderer/state/store';
import { changeWorkspace } from '@/renderer/state/core';
import { resetPersistence } from '@/renderer/state/persistence';
import { resetPreferences } from '@/renderer/state/preferences';

const pane: DiffRecord = {
  id: 'comparison',
  type: 'diff',
  path: '/fixtures/right.txt',
  left: { kind: 'file', path: '/fixtures/left.txt' },
  right: { kind: 'file', path: '/fixtures/right.txt' },
};
const resource = (file: string) =>
  ({
    id: file,
    url: `viewer-resource://test/asset/${file.split('/').at(-1)}`,
    entry: { path: file, name: file.split('/').at(-1), mime: 'text/plain' },
  }) as Resource;
const version = { identity: temporalIdentity('1:1'), modified: 1, size: 8, sha256: '1'.repeat(64) };
/** The files on disk: a write gives a file another date, as a real one does. */
const disk = new Map<string, { text: string; modified: number }>();
const write = (file: string, text: string) =>
  disk.set(file, { text, modified: (disk.get(file)?.modified ?? 0) + 1 });
const listeners = new Set<(event: DesktopEvent) => void>();
const folderChanged = () =>
  act(async () => {
    for (const listener of listeners) listener({ type: 'folder-changed', path: '/fixtures' });
  });
const viewer = {
  save: vi.fn(async () => {}),
  resource: vi.fn(async (file: string) => resource(file)),
  stat: vi.fn(async (file: string) => {
    const found = disk.get(file);
    if (!found) throw new Error('No such file');
    return { path: file, kind: 'file', identity: '1:1', size: 8, modified: found.modified };
  }),
  read: vi.fn(async (id: string) => ({
    text: disk.get(id)!.text,
    binary: false,
    truncated: false,
  })),
  watch: vi.fn(async () => {}),
  unwatch: vi.fn(async () => {}),
  release: vi.fn(async () => {}),
  onEvent: vi.fn((listener: (event: DesktopEvent) => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }),
  textOpen: vi.fn(async () => ({
    editable: true as boolean,
    reason: 'The file is read-only.',
    document: { file: pane.path, text: 'Changed\n', bom: false, version },
  })),
  textEditEnd: vi.fn(async () => {}),
  bufferRead: vi.fn(async () => null),
  bufferWrite: vi.fn(async () => {}),
  bufferDiscard: vi.fn(async () => {}),
};

beforeAll(() => {
  const rect = new DOMRect();
  Range.prototype.getBoundingClientRect = () => rect;
  Range.prototype.getClientRects = () =>
    ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as DOMRectList;
});
beforeEach(() => {
  vi.clearAllMocks();
  viewer.resource.mockImplementation(async (file) => resource(file));
  disk.clear();
  write('/fixtures/left.txt', 'Original\n');
  write('/fixtures/right.txt', 'Changed\n');
  viewer.textOpen.mockImplementation(async () => {
    const { text, modified } = disk.get(pane.path)!;
    return {
      editable: true,
      reason: 'The file is read-only.',
      document: { file: pane.path, text, bom: false, version: { ...version, modified } },
    };
  });
  Object.assign(window, { viewer });
  initialize({ home: '/fixtures', platform: 'darwin', state: null, locations: [], openPaths: [] });
  changeWorkspace((space) => ({ ...space, panes: [pane], roots: [pane.id] }));
});
afterEach(() => {
  cleanup();
  resetPersistence();
  resetPreferences();
});

function Scene() {
  const current = useViewer((state) => activeWorkspace(state).panes[0] as DiffRecord);
  return createElement(DiffPlane, { pane: current });
}

describe('comparison resource and editor lifetime', () => {
  it('unwinds a successful resource and watcher when the other source fails', async () => {
    viewer.resource.mockImplementation(async (file) => {
      if (file.endsWith('right.txt')) throw new Error('Right source missing');
      return resource(file);
    });
    render(createElement(Scene));
    await screen.findByText('Right source missing');
    await waitFor(() => expect(viewer.release).toHaveBeenCalledWith('/fixtures/left.txt'));
    expect(viewer.unwatch).toHaveBeenCalledTimes(1);
  });

  it('releases a late acquisition after the other side has already failed', async () => {
    let finish!: (value: Resource) => void;
    viewer.resource.mockImplementation(async (file) => {
      if (file.endsWith('right.txt')) throw new Error('Right source missing');
      return new Promise<Resource>((resolve) => {
        finish = resolve;
      });
    });
    const view = render(createElement(Scene));
    await screen.findByText('Right source missing');
    expect(viewer.release).not.toHaveBeenCalled();
    await act(async () => finish(resource('/fixtures/left.txt')));
    expect(viewer.release).toHaveBeenCalledExactlyOnceWith('/fixtures/left.txt');
    view.unmount();
    expect(viewer.release).toHaveBeenCalledTimes(1);
  });

  it('unwatches a late watch acknowledgement after the comparison closes', async () => {
    let acknowledge!: () => void;
    viewer.watch.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          acknowledge = resolve;
        }),
    );
    const view = render(createElement(Scene));
    await waitFor(() => expect(view.container.querySelectorAll('.cm-editor')).toHaveLength(2));
    view.unmount();
    expect(viewer.unwatch).not.toHaveBeenCalled();
    await act(async () => acknowledge());
    expect(viewer.unwatch).toHaveBeenCalledTimes(1);
    expect(viewer.release).toHaveBeenCalledTimes(2);
  });

  it('shows a readable comparison immediately when the right file cannot be edited', async () => {
    viewer.textOpen.mockResolvedValueOnce({
      editable: false,
      reason: 'The file is read-only.',
      document: { file: pane.path, text: 'Changed\n', bom: false, version },
    });
    const view = render(createElement(Scene));
    await waitFor(() => expect(view.container.querySelector('.cm-mergeView')).not.toBeNull());
    expect(view.container.textContent).toContain('Original');
    expect(view.container.textContent).toContain('Changed');
    expect(view.container.textContent).not.toContain("Can't edit this file here");
  });

  it('retains text, selection and undo through an unrelated rename without reopening sources', async () => {
    const view = render(createElement(Scene));
    await waitFor(() => expect(view.container.querySelectorAll('.cm-editor')).toHaveLength(2));
    const editor = EditorView.findFromDOM(
      view.container.querySelectorAll<HTMLElement>('.cm-editor')[1]!,
    )!;
    act(() => editor.dispatch({ changes: { from: 0, insert: 'Kept ' }, selection: { anchor: 5 } }));
    const acquisitions = viewer.resource.mock.calls.length;
    act(() =>
      receiveFileChanges([{ source: '/unrelated/a.txt', destination: '/unrelated/b.txt' }]),
    );
    await act(async () => {});
    const current = EditorView.findFromDOM(
      view.container.querySelectorAll<HTMLElement>('.cm-editor')[1]!,
    )!;
    expect(current).toBe(editor);
    expect(current.state.sliceDoc()).toBe('Kept Changed\n');
    expect(current.state.selection.main.head).toBe(5);
    expect(viewer.resource).toHaveBeenCalledTimes(acquisitions);
    act(() => expect(undo(current)).toBe(true));
    expect(current.state.sliceDoc()).toBe('Changed\n');
  });
});

const editors = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>('.cm-editor')].map((element) =>
    EditorView.findFromDOM(element)!,
  );
const texts = (container: HTMLElement) =>
  editors(container).map((editor) => editor.state.sliceDoc());
async function openComparison() {
  const { container } = render(createElement(Scene));
  await waitFor(() => expect(editors(container)).toHaveLength(2));
  return container;
}
const wait = (time: number) => act(() => new Promise<void>((done) => setTimeout(done, time)));
/** Longer than the time a file must stay as it is before it is read. */
const settled = { timeout: 3000 };

describe('a comparison whose files change', () => {
  it('shows a new left version by itself, and says which file changed', async () => {
    const container = await openComparison();
    write('/fixtures/left.txt', 'Original, revised\n');
    await folderChanged();
    await waitFor(
      () => expect(texts(container)).toEqual(['Original, revised\n', 'Changed\n']),
      settled,
    );
    expect(screen.getByRole('status').textContent).toContain('left.txt changed · refreshed at');
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
  });

  it('keeps the chosen difference when the right file changes above it', async () => {
    write('/fixtures/right.txt', 'one\ntwo\nthree\n');
    const container = await openComparison();
    act(() => editors(container)[1]!.dispatch({ selection: { anchor: 8 } }));
    write('/fixtures/right.txt', 'zero\none\ntwo\nthree\n');
    await folderChanged();
    await waitFor(() => expect(texts(container)[1]).toBe('zero\none\ntwo\nthree\n'), settled);
    expect(editors(container)[1]!.state.selection.main.head).toBe('zero\none\ntwo\n'.length);
  });

  it('waits for a file that is still being written', async () => {
    const container = await openComparison();
    const reads = () => viewer.read.mock.calls.length;
    const before = reads();
    write('/fixtures/left.txt', 'Ori');
    await folderChanged();
    await wait(250);
    write('/fixtures/left.txt', 'Original, whole\n');
    await wait(250);
    expect(reads()).toBe(before);
    await waitFor(() => expect(texts(container)[0]).toBe('Original, whole\n'), settled);
    expect(reads()).toBe(before + 1);
  });

  it('never refreshes over unsaved edits, and keeps them in the refresh it offers', async () => {
    const container = await openComparison();
    act(() => editors(container)[1]!.dispatch({ changes: { from: 0, insert: 'Mine: ' } }));
    write('/fixtures/left.txt', 'Original, revised\n');
    await folderChanged();
    const refresh = await screen.findByRole('button', { name: 'Refresh' }, settled);
    expect(texts(container)).toEqual(['Original\n', 'Mine: Changed\n']);
    expect(refresh.parentElement!.textContent).toContain('keeps your unsaved edits');

    fireEvent.click(refresh);
    await waitFor(
      () => expect(texts(container)).toEqual(['Original, revised\n', 'Mine: Changed\n']),
      settled,
    );
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
    expect(screen.getByText(/Your unsaved edits are older than left\.txt/)).toBeTruthy();
    act(() => expect(undo(editors(container)[1]!)).toBe(true));
    expect(texts(container)[1]).toBe('Changed\n');
  });

  it('leaves unsaved edits to the editor’s question when their own file changed', async () => {
    const container = await openComparison();
    act(() => editors(container)[1]!.dispatch({ changes: { from: 0, insert: 'Mine: ' } }));
    write('/fixtures/right.txt', 'Changed elsewhere\n');
    await folderChanged();
    await screen.findByRole('button', { name: 'Save Over It' }, settled);
    expect(texts(container)[1]).toBe('Mine: Changed\n');
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
  });

  it('says that a file is gone, keeps showing it, and recovers when it returns', async () => {
    const container = await openComparison();
    const left = disk.get('/fixtures/left.txt')!;
    disk.delete('/fixtures/left.txt');
    await folderChanged();
    await screen.findByText(/left\.txt was moved, renamed or deleted/, {}, settled);
    expect(texts(container)).toEqual(['Original\n', 'Changed\n']);
    disk.set('/fixtures/left.txt', left);
    await folderChanged();
    await waitFor(() => expect(screen.queryByText(/was moved/)).toBeNull(), settled);
  });

  it('says why a new version could not be read, and keeps the older one', async () => {
    const container = await openComparison();
    write('/fixtures/left.txt', 'x');
    viewer.read.mockResolvedValueOnce({ text: '', binary: true, truncated: false });
    await folderChanged();
    await screen.findByText(/Text comparisons require complete text files/, {}, settled);
    expect(texts(container)[0]).toBe('Original\n');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(texts(container)[0]).toBe('x'), settled);
  });

  it('answers Refresh Comparison when nothing changed, and reads nothing again', async () => {
    await openComparison();
    const reads = viewer.read.mock.calls.length;
    act(() => comparisonRefresh(pane.id)!());
    await screen.findByText(/Up to date · checked at/);
    expect(viewer.read).toHaveBeenCalledTimes(reads);
  });

  it('says nothing about a save that leaves the text it shows', async () => {
    const container = await openComparison();
    write('/fixtures/right.txt', 'Changed\n');
    await folderChanged();
    await wait(600);
    expect(texts(container)[1]).toBe('Changed\n');
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('the place in a comparison’s text', () => {
  const place = { text: 'a\nb\nc\n', anchor: 4, head: 4, topLine: 2, offset: 3, focused: false };

  it('follows its words past text added and removed before them', () => {
    expect(placeIn(place, 'new\na\nb\nc\n')).toMatchObject({ head: 8, topLine: 6, offset: 3 });
    expect(placeIn(place, 'b\nc\n')).toMatchObject({ head: 2, topLine: 0 });
  });

  it('stays inside a shorter text', () => {
    expect(placeIn(place, '').head).toBe(0);
  });
});
