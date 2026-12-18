// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileEntry } from '../src/domain/contracts';
import type { FolderActions } from '../src/renderer/commands/folder';
import { folderCommands } from '../src/renderer/commands/folder';
import type { CommandContext } from '../src/renderer/commands/registry';
import { DiskImageDialog } from '../src/renderer/explorer/DiskImageDialog';
import { getState, initialize } from '../src/renderer/state/store';
import { update } from '../src/renderer/state/core';

const item = (parent: string, name: string, directory: boolean): FileEntry => ({
  path: parent + '/' + name,
  parent,
  name,
  extension: directory ? '' : (name.split('.').pop() ?? ''),
  kind: directory ? 'directory' : 'file',
  directory,
  size: 10,
  modified: 1,
  created: 1,
  hidden: false,
  mime: directory ? 'inode/directory' : 'text/plain',
  identity: name,
});
const folder = item('/Users/a/Projects', 'Field notes', true);
const context = (selection: FileEntry[], directory = '/Users/a/Projects'): CommandContext => ({
  scope: 'files',
  workspaceID: 'w',
  selection,
  directory,
  clipboard: null,
  jobs: [],
});
const operate = vi.fn(async (_request: unknown) => 'job');

beforeEach(() => {
  operate.mockClear();
  operate.mockResolvedValue('job');
  Object.assign(window, { viewer: { operate } });
  // jsdom has no dialog top layer
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
  initialize({ home: '/Users/a', platform: 'darwin', state: null, locations: [], openPaths: [] });
});
afterEach(cleanup);

const command = (actions: Partial<FolderActions>) =>
  folderCommands(
    new Proxy(actions, {
      get: (target, key) => (key in target ? target[key as keyof FolderActions] : vi.fn()),
      has: () => true,
    }) as FolderActions,
  ).find((entry) => entry.id === 'new-disk-image')!;

describe('New Disk Image from Folder…', () => {
  it('is offered for one selected folder, in the Files group, and opens its dialog', () => {
    const diskImage = vi.fn();
    const entry = command({ diskImage });
    expect(entry.label).toBe('New Disk Image from Folder…');
    expect(entry.group).toBe('Files');
    expect(entry.when?.(context([folder]))).toBe(true);
    expect(entry.when?.(context([item('/Users/a/Projects', 'Notes.txt', false)]))).toBe(false);
    expect(entry.when?.(context([folder, item('/Users/a/Projects', 'Other', true)]))).toBe(false);
    expect(entry.when?.(context([]))).toBe(false);
    void entry.run(context([folder]));
    expect(diskImage).toHaveBeenCalledWith(context([folder]));
    expect(operate).not.toHaveBeenCalled();
  });

  it('is not offered in the Mac App Store build, which makes no images, or off a Mac', () => {
    const entry = command({ diskImage: vi.fn() });
    const state = getState();
    update({ ...state, settings: { ...state.settings, appStore: true } });
    expect(entry.when?.(context([folder]))).toBe(false);
    update({
      ...state,
      settings: { ...state.settings, appStore: undefined },
      bootstrap: { ...state.bootstrap, platform: 'linux' },
    });
    expect(entry.when?.(context([folder]))).toBe(false);
  });
});

describe('the disk image dialog', () => {
  const open = (selection = [folder], directory?: string) => {
    const onClose = vi.fn();
    const view = render(
      <DiskImageDialog context={context(selection, directory)} onClose={onClose} />,
    );
    const name = view.getByRole('textbox', { name: 'Name' }) as HTMLInputElement;
    const format = (label: string) => view.getByRole('radio', { name: label });
    return { view, name, format, onClose };
  };

  it('starts with the folder’s own name and the compressed format, and says what each format is for', () => {
    const { view, name, format } = open();
    expect(view.getByRole('dialog', { name: 'New Disk Image from “Field notes”' })).toBeDefined();
    expect(name.value).toBe('Field notes.dmg');
    // ready to type over, the extension kept
    expect([name.selectionStart, name.selectionEnd]).toEqual([0, 'Field notes'.length]);
    expect(format('Compressed, read-only').getAttribute('aria-checked')).toBe('true');
    expect(format('Writable').getAttribute('aria-checked')).toBe('false');
    expect(view.getByText('For sending: smaller, and its files cannot be changed.')).toBeDefined();
    fireEvent.click(format('Writable'));
    expect(
      view.getByText('Its files can be changed. It has the room they take now and little more.'),
    ).toBeDefined();
  });

  it('keeps a typed name when the format changes, and the format when the name changes', () => {
    const { name, format } = open();
    fireEvent.change(name, { target: { value: 'Survey 2026' } });
    fireEvent.click(format('Writable'));
    expect(name.value).toBe('Survey 2026');
    fireEvent.change(name, { target: { value: 'Survey 2027' } });
    expect(format('Writable').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(format('Compressed, read-only'));
    expect(name.value).toBe('Survey 2027');
  });

  it('starts one job that writes the image beside the folder, with .dmg added to a bare name', async () => {
    // a search result's folder is not in the folder shown: the image still goes beside it
    const { view, name, format, onClose } = open([folder], '/Users/a/Search');
    fireEvent.change(name, { target: { value: 'Survey 2026' } });
    fireEvent.click(format('Writable'));
    fireEvent.click(view.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(operate).toHaveBeenCalledOnce();
    expect(operate.mock.calls[0]![0]).toMatchObject({
      kind: 'disk-image',
      sources: ['/Users/a/Projects/Field notes'],
      destination: '/Users/a/Projects',
      name: 'Survey 2026.dmg',
      imageFormat: 'writable',
    });
  });

  it('stays open and says why when the job cannot start', async () => {
    operate.mockRejectedValueOnce(new Error('Make a disk image from one folder at a time.'));
    const { view, name, onClose } = open();
    fireEvent.click(view.getByRole('button', { name: 'Create' }));
    expect((await view.findByRole('alert')).textContent).toBe(
      'Make a disk image from one folder at a time.',
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(name.value).toBe('Field notes.dmg');
    expect(view.getByRole('button', { name: 'Create' })).toHaveProperty('disabled', false);
  });

  it('offers nothing to create without a name, and Cancel starts nothing', () => {
    const { view, name, onClose } = open();
    fireEvent.change(name, { target: { value: '   ' } });
    expect(view.getByRole('button', { name: 'Create' })).toHaveProperty('disabled', true);
    fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(operate).not.toHaveBeenCalled();
  });
});
