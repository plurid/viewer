// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TrashItem, TrashSnapshot } from '../src/domain/files/trash';
import { initialize, receiveJob } from '../src/renderer/state/store';
import { WorkspaceContext, type WorkspaceController } from '../src/renderer/workspace/context';
import { Trash } from '../src/renderer/ui/trash/Trash';
import { deferred } from './support/deferred';
import { mockElementBox } from './support/layout';

const folder = (id: string): TrashItem => ({
  id,
  name: id,
  directory: true,
  location: 'Home',
  size: 0,
});
const snapshot = (items: TrashItem[], ancestors: TrashItem[] = []): TrashSnapshot => ({
  items,
  ancestors,
  locations: [],
  revision: 'one',
  truncated: false,
  canEmpty: false,
});
const list = vi.fn<(id?: string) => Promise<TrashSnapshot>>();
const putBack = vi.fn(async () => ({ cancelled: false, restored: 1 }));

beforeEach(() => {
  mockElementBox(800, 360);
  list.mockReset();
  putBack.mockClear();
  Object.assign(window, {
    viewerNative: true,
    viewer: { save: vi.fn(), trashList: list, trashRestore: putBack },
  });
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  initialize({ home: '/fixtures', platform: 'darwin', locations: [], state: null, openPaths: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function showTrash() {
  render(
    <WorkspaceContext.Provider value={{} as WorkspaceController}>
      <Trash onClose={vi.fn()} />
    </WorkspaceContext.Provider>,
  );
}

it('explains the batch limit before sending an oversized Put Back request', async () => {
  list.mockResolvedValue(
    snapshot(Array.from({ length: 1001 }, (_, index) => folder(String(index)))),
  );
  showTrash();
  const view = await screen.findByRole('listbox');
  fireEvent.keyDown(view, { key: 'a', metaKey: true });
  fireEvent.click(screen.getByRole('button', { name: /Put Back To/ }));
  expect((await screen.findByRole('alert')).textContent).toContain('1,000');
  expect(putBack).not.toHaveBeenCalled();
});

it('shows a queued Put Back and lets the person answer the blocking conflict', async () => {
  list.mockResolvedValue(snapshot([{ ...folder('Project'), originalPath: '/fixtures/Project' }]));
  const pending = deferred<{ cancelled: boolean; restored: number }>();
  putBack.mockImplementationOnce(() => pending.promise);
  const resolveCollision = vi.fn(async () => {});
  Object.assign(window.viewer, { resolveCollision });
  showTrash();
  fireEvent.click(await screen.findByRole('option', { name: /Project/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Put Back' }));
  act(() =>
    receiveJob({
      id: 'existing',
      revision: 3,
      kind: 'copy',
      status: 'collision',
      sources: ['/fixtures/B'],
      bytesDone: 0,
      bytesTotal: 0,
      itemsDone: 0,
      itemsTotal: 1,
      completed: [],
      errors: [],
      errorCount: 0,
      undoable: false,
      collision: { source: '/fixtures/B', destination: '/another/B' },
    }),
  );
  expect(screen.getByText('Waiting for a file decision')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  expect(resolveCollision).toHaveBeenCalledWith('existing', 'skip', false, 3);
  await act(async () => pending.resolve({ cancelled: false, restored: 1 }));
  expect(screen.queryByText('Waiting for a file decision')).toBeNull();
});

it('confirms Put Back using the same words as the command', async () => {
  list.mockResolvedValue(snapshot([{ ...folder('Project'), originalPath: '/fixtures/Project' }]));
  showTrash();
  fireEvent.click(await screen.findByRole('option', { name: /Project/ }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Put Back' })));
  expect(putBack).toHaveBeenCalledWith(['Project'], 'original');
  expect(screen.getByText('1 item put back.')).toBeTruthy();
});

it('returns exactly one level when Backspace races a nested folder load', async () => {
  const parent = folder('Parent');
  const child = folder('Child');
  const pending = deferred<TrashSnapshot>();
  list.mockImplementation(async (id) =>
    !id ? snapshot([parent]) : id === parent.id ? snapshot([child], [parent]) : pending.promise,
  );
  showTrash();
  fireEvent.doubleClick(await screen.findByRole('option', { name: /Parent/ }));
  fireEvent.doubleClick(await screen.findByRole('option', { name: /Child/ }));
  expect(list).toHaveBeenLastCalledWith(child.id);
  fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Backspace' });
  await act(async () => pending.resolve(snapshot([], [parent, child])));
  expect(list).toHaveBeenLastCalledWith(parent.id);
  expect(screen.getByRole('option', { name: /Child/ })).toBeTruthy();
});
