// @vitest-environment jsdom
/** Compress As…, and Extract Here on archives that need a password. */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileEntry } from '@/domain/contracts';
import { archiveWrongPasswordMessage } from '@/domain/operations/archives';
import { createOperationHandlers } from '@/desktop/ipc/operation-handlers';
import type { FolderActions } from '@/renderer/commands/folder';
import { folderCommands } from '@/renderer/commands/folder';
import type { CommandContext } from '@/renderer/commands/registry';
import { ArchivePasswordDialog } from '@/renderer/explorer/ArchivePasswordDialog';
import { CompressDialog } from '@/renderer/explorer/CompressDialog';
import { getState, initialize } from '@/renderer/state/store';
import { update } from '@/renderer/state/core';

const item = (name: string, directory = false, parent = '/Users/a/Trips'): FileEntry => ({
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
  mime: '',
  identity: name,
});
const context = (selection: FileEntry[], more: Partial<CommandContext> = {}): CommandContext => ({
  scope: 'files',
  workspaceID: 'w',
  selection,
  directory: '/Users/a/Trips',
  clipboard: null,
  jobs: [],
  ...more,
});
const operate = vi.fn(async (_request: unknown) => 'job');
/** The password that opens each archive. */
let passwords: Record<string, string>;
const archiveLock = vi.fn(async (path: string, password?: string) => ({
  state: passwords[path] === undefined || passwords[path] === password ? 'open' : 'locked',
  first: path.replace(/\.\d{3}$/, '.001'),
}));

beforeEach(() => {
  passwords = {};
  operate.mockClear();
  archiveLock.mockClear();
  Object.assign(window, { viewer: { operate, archiveLock } });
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

const command = (id: string, actions: Partial<FolderActions> = {}) =>
  folderCommands(actions as FolderActions).find((entry) => entry.id === id)!;

describe('Extract Here', () => {
  it('is offered for every kind it opens, and only plain ones off a Mac', () => {
    const { when } = command('extract');
    const offered = (...names: string[]) => when!(context(names.map((name) => item(name))));
    for (const name of ['a.zip', 'a.TGZ', 'a.7z', 'a.rar', 'a.tar.xz', 'a.tbz2', 'a.iso'])
      expect(offered(name), name).toBe(true);
    // a lone compressed file, and the parts of a split archive
    for (const name of ['a.gz', 'a.txt.zst', 'a.zip.001', 'a.z01', 'a.part2.rar'])
      expect(offered(name), name).toBe(true);
    for (const name of ['a.txt', 'zip', 'a.001', '.gz']) expect(offered(name), name).toBe(false);
    const state = getState();
    update({ ...state, bootstrap: { ...state.bootstrap, platform: 'linux' } });
    expect(offered('a.zip', 'a.tar.gz')).toBe(true);
    expect(offered('a.7z')).toBe(false);
  });

  it('extracts a split archive once, from its first part', async () => {
    const parts = ['a.7z.002', 'a.7z.003', 'b.zip'].map((name) => item(name));
    await command('extract').run(context(parts));
    expect(operate.mock.calls).toEqual([
      [
        {
          kind: 'extract',
          sources: ['/Users/a/Trips/a.7z.001', '/Users/a/Trips/b.zip'],
          destination: '/Users/a/Trips',
        },
      ],
    ]);
  });

  it('adds the other selected items to the one archive among them', async () => {
    const add = command('add-to-archive');
    const offered = (...names: string[]) => add.when!(context(names.map((name) => item(name))));
    expect(offered('a.zip', 'b.txt')).toBe(true);
    expect(offered('a.zip')).toBe(false);
    expect(offered('a.zip', 'b.7z')).toBe(false);
    expect(offered('a.rar', 'b.txt')).toBe(false);
    expect(add.humanOnly).toBe(true);
    await add.run(context(['b.txt', 'a.zip', 'c.txt'].map((name) => item(name))));
    expect(operate).toHaveBeenCalledWith({
      kind: 'archive-add',
      sources: ['/Users/a/Trips/b.txt', '/Users/a/Trips/c.txt'],
      destination: '/Users/a/Trips',
      name: 'a.zip',
    });
  });

  it('starts the open archives and asks for the passwords of the others', async () => {
    const [open, locked] = [item('open.zip'), item('locked.7z')];
    passwords[locked.path] = 'secret';
    const unlock = vi.fn();
    await command('extract', { unlock }).run(context([open, locked]));
    expect(operate.mock.calls).toEqual([
      [{ kind: 'extract', sources: [open.path], destination: '/Users/a/Trips' }],
    ]);
    expect(unlock).toHaveBeenCalledWith([{ entry: locked, destination: '/Users/a/Trips' }]);
  });

  it('refuses a locked archive to an agent, without a dialog', async () => {
    const locked = item('locked.7z');
    passwords[locked.path] = 'secret';
    const unlock = vi.fn();
    const run = async () =>
      command('extract', { unlock }).run(context([locked], { agentDispatchID: 'agent' }));
    await expect(run()).rejects.toThrow();
    expect(unlock).not.toHaveBeenCalled();
    expect(operate).not.toHaveBeenCalled();
  });
});

describe('the password dialog', () => {
  it('says a password is wrong, then extracts, and asks once for archives that share it', async () => {
    const archives = ['a.7z', 'b.7z', 'c.7z'].map((name) => ({
      entry: item(name),
      destination: '/Users/a/Trips',
    }));
    const [a, b, c] = archives.map(({ entry }) => entry.path) as [string, string, string];
    passwords = { [a]: 'one', [b]: 'one', [c]: 'two' };
    const onClose = vi.fn();
    const view = render(<ArchivePasswordDialog archives={archives} onClose={onClose} />);
    const field = view.getByLabelText('Password') as HTMLInputElement;
    const enter = (value: string) => {
      fireEvent.change(field, { target: { value } });
      fireEvent.click(view.getByRole('button', { name: 'Extract' }));
    };
    enter('no');
    expect((await view.findByRole('alert')).textContent).toBe(archiveWrongPasswordMessage);
    expect(operate).not.toHaveBeenCalled();
    enter('one');
    await view.findByRole('dialog', { name: 'Password for “c.7z”' });
    expect(field.value).toBe('');
    enter('two');
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(operate.mock.calls.map(([request]) => request)).toEqual([
      { kind: 'extract', sources: [a], destination: '/Users/a/Trips', password: 'one' },
      { kind: 'extract', sources: [b], destination: '/Users/a/Trips', password: 'one' },
      { kind: 'extract', sources: [c], destination: '/Users/a/Trips', password: 'two' },
    ]);
  });
});

describe('Compress As…', () => {
  it('is for the person, on a Mac, outside the App Store build', () => {
    const entry = command('compress-as', { compressAs: vi.fn() });
    expect(entry.humanOnly).toBe(true);
    expect(entry.when!(context([item('Trip', true)]))).toBe(true);
    const state = getState();
    update({ ...state, settings: { ...state.settings, appStore: true } });
    expect(entry.when!(context([item('Trip', true)]))).toBe(false);
  });

  const open = (selection: FileEntry[]) => {
    const onClose = vi.fn();
    const view = render(<CompressDialog context={context(selection)} onClose={onClose} />);
    const field = (label: string) => view.getByLabelText(label) as HTMLInputElement;
    const type = (label: string, value: string) =>
      fireEvent.change(field(label), { target: { value } });
    const choose = (name: string) => fireEvent.click(view.getByRole('radio', { name }));
    const compress = view.getByRole('button', { name: 'Compress' }) as HTMLButtonElement;
    return { view, onClose, field, type, choose, compress };
  };

  it('changes the ending with the format and keeps the name', () => {
    const { field, choose, type } = open([item('Trip', true), item('b.txt')]);
    expect(field('Name').value).toBe('Archive.zip');
    type('Name', 'Summer.zip');
    choose('7-Zip');
    expect(field('Name').value).toBe('Summer.7z');
    choose('TAR');
    expect(field('Name').value).toBe('Summer.tar.gz');
    expect(field('Password again').matches(':disabled')).toBe(true);
  });

  it('starts one job once both passwords are the same', async () => {
    const { view, onClose, type, choose, compress } = open([item('Trip', true)]);
    type('Password (optional)', 'țară');
    expect(compress.disabled).toBe(true);
    expect(view.getByRole('alert').textContent).toContain('7-Zip takes any');
    choose('7-Zip');
    type('Password again', 'tara');
    fireEvent.click(compress);
    expect((await view.findByRole('alert')).textContent).toBe(
      'The two passwords are not the same.',
    );
    expect(operate).not.toHaveBeenCalled();
    type('Password again', 'țară');
    fireEvent.click(compress);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(operate.mock.calls[0]![0]).toMatchObject({
      kind: 'compress',
      sources: ['/Users/a/Trips/Trip'],
      destination: '/Users/a/Trips',
      name: 'Trip.7z',
      archiveFormat: '7z',
      password: 'țară',
    });
  });
});

describe('the desktop’s side', () => {
  const handlers = (agent: boolean) => {
    const start = vi.fn((_request: unknown, _actor?: string) => 'job');
    const recorded = vi.fn(async () => {});
    const table = createOperationHandlers({
      operations: { start },
      passwords: { hold: () => 'ticket' },
      archives: { available: () => true, locked: async () => true, opens: async () => true },
      access: async () => {},
      isAgent: () => agent,
      recorded,
    } as unknown as Parameters<typeof createOperationHandlers>[0]);
    return { table, start, recorded };
  };
  const request = {
    kind: 'extract' as const,
    sources: ['/a.7z'],
    destination: '/',
    password: 'secret',
  };

  it('hands a job the ticket, never the password', async () => {
    const { table, start, recorded } = handlers(false);
    await table.operate([request], 1);
    expect(start.mock.calls[0]![0]).toEqual({
      kind: 'extract',
      sources: ['/a.7z'],
      destination: '/',
      passwordTicket: 'ticket',
    });
    expect(JSON.stringify(recorded.mock.calls)).not.toContain('secret');
  });

  it('takes no password from an agent', async () => {
    const { table, start } = handlers(true);
    await expect(table.operate([request], 1)).rejects.toThrow('Only the person');
    await expect(table.archiveLock(['/a.7z', 'guess'], 1)).rejects.toThrow('Only the person');
    expect(start).not.toHaveBeenCalled();
  });
});
