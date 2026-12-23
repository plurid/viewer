// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileEntry } from '@/domain/contracts';
import type { FileInformation as Information } from '@/domain/files/information';
import { FileInformation } from '@/renderer/explorer/FileInformation';
import { copyChecksums } from '@/renderer/explorer/checksum';
import { lockItems } from '@/renderer/explorer/locking';
import { getState, initialize } from '@/renderer/state/store';

const entry = (name: string): FileEntry => ({
  path: `/fixtures/${name}`,
  parent: '/fixtures',
  name,
  directory: false,
  kind: 'file',
  extension: 'txt',
  size: 10,
  created: 1,
  modified: 2,
  hidden: false,
  mime: 'text/plain',
  identity: name,
});
const hash = 'a'.repeat(64);
let held: Map<string, Information>;
const viewer = {
  fileInformation: vi.fn(async (path: string) => held.get(path)!),
  fileInformationUpdate: vi.fn(
    async (path: string, revision: string, patch: Partial<Information>) => {
      const before = held.get(path)!;
      if (before.revision !== revision) throw new Error('Reload file information before saving.');
      const next = { ...before, ...patch, revision: String(Number(revision) + 1) };
      held.set(path, next);
      return next;
    },
  ),
  stat: vi.fn(async (path: string) => entry(path.split('/').pop()!)),
  checksum: vi.fn(async (_path: string, _id: string) => hash),
  checksumCancel: vi.fn(async (_id: string) => {}),
  clipboardWriteText: vi.fn(async (_text: string) => {}),
  save: vi.fn(async () => {}),
  folderSizeGet: vi.fn(async () => undefined),
};
const hold = (item: FileEntry, patch: Partial<Information> = {}) =>
  held.set(item.path, {
    path: item.path,
    identity: item.identity,
    revision: '1',
    tags: [],
    comment: '',
    locked: false,
    mode: 0o644,
    owner: 'me',
    group: 'staff',
    allocatedSize: 4096,
    package: false,
    readOnly: false,
    canEdit: true,
    metadataSupported: true,
    metadataReadable: true,
    systemTagNames: [],
    alias: false,
    ...patch,
  } as Information);

beforeEach(() => {
  vi.clearAllMocks();
  held = new Map();
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
  Object.assign(window, { viewer });
  initialize({ home: '/fixtures', platform: 'darwin', state: null, locations: [], openPaths: [] });
});
afterEach(cleanup);

describe('Lock and Unlock', () => {
  it('locks what is not locked yet, and Undo unlocks only those', async () => {
    const items = [entry('a.txt'), entry('b.txt')];
    hold(items[0]!);
    hold(items[1]!, { locked: true });
    await lockItems(items, true);
    expect(viewer.fileInformationUpdate).toHaveBeenCalledTimes(1);
    expect(getState().notice).toBe('Locked “a.txt”.');
    await getState().undoNotice!();
    expect(held.get('/fixtures/a.txt')!.locked).toBe(false);
    expect(held.get('/fixtures/b.txt')!.locked).toBe(true);
  });

  it('keeps the Undo of what changed when a later item is refused', async () => {
    const items = [entry('a.txt'), entry('b.txt')];
    hold(items[0]!);
    hold(items[1]!, { canEdit: false });
    await expect(lockItems(items, true)).rejects.toThrow('Only the owner can lock “b.txt”.');
    expect(getState().notice).toBe('Locked “a.txt”.');
    expect(getState().undoNotice).toBeDefined();
  });
});

describe('SHA-256', () => {
  it('copies one hash alone, and a line for each of several files', async () => {
    await copyChecksums([entry('a.txt')]);
    expect(viewer.clipboardWriteText).toHaveBeenLastCalledWith(hash);
    await copyChecksums([entry('a.txt'), entry('b.txt')]);
    expect(viewer.clipboardWriteText).toHaveBeenLastCalledWith(`${hash}  a.txt\n${hash}  b.txt`);
    expect(getState().notice).toBe('SHA-256 of 2 files copied.');
  });

  it('is calculated in Get Info when asked for, and Cancel stops the read', async () => {
    const item = entry('a.txt');
    hold(item);
    let finish!: (value: string) => void;
    viewer.checksum.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<FileInformation entries={[item]} onClose={() => {}} />);
    await screen.findByLabelText('Locked');
    expect(viewer.checksum).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Calculate' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(viewer.checksumCancel).toHaveBeenCalledWith(viewer.checksum.mock.calls[0]![1]);
    await act(async () => finish('late'));
    expect(screen.queryByText('late')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Calculate' }));
    expect(await screen.findByText(hash)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Copy SHA-256' })).toBeDefined();
  });
});

it('undoes the last Save Changes of Get Info', async () => {
  const item = entry('a.txt');
  hold(item);
  render(<FileInformation entries={[item]} onClose={() => {}} />);
  fireEvent.click(await screen.findByLabelText('Everyone write'));
  fireEvent.click(screen.getByLabelText('Locked'));
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await screen.findByText('Saved');
  expect(held.get(item.path)).toMatchObject({ mode: 0o646, locked: true });
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await screen.findByText('Undone');
  expect(held.get(item.path)).toMatchObject({ mode: 0o644, locked: false });
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull());
});

it('names one item in its title alone, and offers to save only a change', async () => {
  const item = entry('a.txt');
  hold(item);
  render(<FileInformation entries={[item]} onClose={() => {}} />);
  await screen.findByLabelText('Locked');
  expect(screen.getByText('Where').tagName).toBe('DT');
  expect(screen.queryByText('a.txt', { selector: 'dt' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Save Changes' })).toBeNull();
  fireEvent.click(screen.getByLabelText('Locked'));
  expect(screen.getByRole('button', { name: 'Save Changes' })).toBeDefined();
});
