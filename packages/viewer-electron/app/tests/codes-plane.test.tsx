// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Bootstrap, CodesPane, FileEntry } from '@/domain/contracts';
import { codeBatchLimits } from '@/domain/barcodes/batch';
import { codeCommands } from '@/renderer/codes/commands';
import CodesPlane from '@/renderer/codes/CodesPlane';
import { codeReading, resetCodeReadings, startCodeReading } from '@/renderer/codes/session';
import type { CommandContext } from '@/renderer/commands/registry';
import { addContentPane } from '@/renderer/state/panes';
import { getState, initialize } from '@/renderer/state/store';
import { WorkspaceContext } from '@/renderer/workspace/context';
import type { WorkspaceController } from '@/renderer/workspace/context';
import { codeEntry, codesOf } from './support/code-rows';

const pdf = vi.hoisted(() => ({ pages: 1, drawn: [] as number[], closed: 0 }));
vi.mock('@/renderer/layout/pdf', () => ({
  openLayoutDocument: async () => ({
    pages: Array.from({ length: pdf.pages }, () => ({ width: 1, height: 1 })),
    drawing: async (page: number) => {
      pdf.drawn.push(page);
      return { data: new Uint8Array([page % 256]), width: 1, height: 1 };
    },
    close: () => pdf.closed++,
  }),
}));

const paneID = 'codes';
const contents = new Map<string, string[] | Error | Promise<never>>();
const viewer = {
  list: vi.fn(),
  resource: vi.fn(async (path: string) => ({ id: path })),
  release: vi.fn(async () => {}),
  cancelDocument: vi.fn(async () => {}),
  imageCodes: vi.fn(async (id: string) => {
    const held = await contents.get(id);
    if (held instanceof Error) throw held;
    return { width: 1, height: 1, codes: codesOf(...(held ?? [])), truncated: false };
  }),
  pictureCodes: vi.fn(async (png: Uint8Array) => ({
    width: 1,
    height: 1,
    codes: codesOf(`page ${png[0]}`),
    truncated: false,
  })),
  saveCodeTable: vi.fn(async (_request: { csv: string }) => 'job'),
  openAddress: vi.fn(async () => {}),
  clipboardWriteText: vi.fn(async (_text: string) => {}),
  save: vi.fn(async () => {}),
};
const openEvidence = vi.fn(async () => 'preview');
const openPath = vi.fn(async () => {});
const workspace = { openEvidence, openPath } as unknown as WorkspaceController;

const image = (name: string, ...texts: string[]) => {
  contents.set(`/Scans/${name}`, texts);
  return codeEntry(name);
};
const read = (files: FileEntry[]) =>
  startCodeReading(paneID, { folder: '/Scans', files: files.map((file) => file.path) }, files);
const show = () =>
  render(
    <WorkspaceContext.Provider value={workspace}>
      <CodesPlane pane={{ id: paneID, type: 'codes', path: '/Scans' } as CodesPane} />
    </WorkspaceContext.Provider>,
  );
const texts = () => codeReading(paneID).rows.map((row) => row.code.text);

beforeEach(() => {
  contents.clear();
  Object.assign(pdf, { pages: 1, drawn: [], closed: 0 });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.assign(window, { viewer });
  initialize({
    home: '/Scans',
    platform: 'darwin',
    locations: [],
    state: null,
    openPaths: [],
  } as unknown as Bootstrap);
  addContentPane({ id: paneID, type: 'codes', path: '/Scans' } as never);
});
afterEach(() => {
  cleanup();
  resetCodeReadings();
  vi.unstubAllGlobals();
});

it('lists codes in the files’ order and counts what gave none', async () => {
  contents.set('/Scans/bad.png', new Error('The picture could not be read for codes.'));
  await read([
    image('a.png', 'one', 'two'),
    codeEntry('bad.png'),
    image('empty.png'),
    codeEntry('b.pdf'),
  ]);
  const reading = codeReading(paneID);
  expect(texts()).toEqual(['one', 'two', 'page 1']);
  expect([reading.phase, reading.finished]).toEqual(['done', 4]);
  expect(reading.without.map((file) => file.name)).toEqual(['empty.png']);
  expect(reading.unreadable.map((note) => note.file.name)).toEqual(['bad.png']);
  expect(viewer.release).toHaveBeenCalledTimes(3);
  expect(pdf.closed).toBe(1);
  show();
  expect(screen.getByText(/1 file without a code · 1 file that could not be read/)).toBeTruthy();
  expect(screen.getByText('empty.png')).toBeTruthy();
});

it('stops at once, cancels the read under way and keeps what was found', async () => {
  contents.set('/Scans/slow.png', new Promise<never>(() => {}));
  const done = read([image('a.png', 'one'), codeEntry('slow.png'), image('c.png', 'three')]);
  show();
  await waitFor(() => expect(texts()).toEqual(['one']));
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  await act(() => done);
  expect(codeReading(paneID).phase).toBe('stopped');
  // what a later file had already given is listed too
  expect(texts()).toEqual(['one', 'three']);
  expect(viewer.cancelDocument).toHaveBeenCalledWith('/Scans/slow.png', expect.any(String));
  expect(screen.getByRole('button', { name: 'Read Again' })).toBeTruthy();
});

it('reads a long PDF up to its limit and says so', async () => {
  pdf.pages = codeBatchLimits.pagesPerFile + 5;
  await read([codeEntry('long.pdf')]);
  expect(pdf.drawn).toHaveLength(codeBatchLimits.pagesPerFile);
  expect(codeReading(paneID).partial[0]!.message).toBe('200 of its 205 pages were read.');
});

it('ends with a message when the table is full', async () => {
  // one picture lists 64 codes at most
  const full = Array.from({ length: 64 }, (_, at) => `c${at}`);
  await read(Array.from({ length: 80 }, (_, at) => image(`${at}.png`, ...full)));
  const reading = codeReading(paneID);
  expect(reading.rows).toHaveLength(codeBatchLimits.codes);
  expect(reading.message).toMatch(/^The table is full at/);
});

it('reads nothing when it comes back with its workspace', () => {
  show();
  expect(screen.getByText('Nothing read yet')).toBeTruthy();
  expect(viewer.list).not.toHaveBeenCalled();
  expect(viewer.resource).not.toHaveBeenCalled();
});

it('opens nothing by itself, opens a file at its code, and saves a harmless CSV', async () => {
  await read([image('a.png', 'https://example.com/x'), image('b.png', '=1+1')]);
  show();
  expect(viewer.openAddress).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: 'Open in Browser' }));
  expect(viewer.openAddress).toHaveBeenCalledExactlyOnceWith('https://example.com/x');
  fireEvent.keyDown(screen.getByRole('grid'), { key: 'Enter' });
  expect(openEvidence).toHaveBeenCalledWith(
    expect.objectContaining({ path: '/Scans/a.png' }),
    paneID,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
  await waitFor(() => expect(viewer.clipboardWriteText).toHaveBeenCalledWith('a.png'));
  fireEvent.click(screen.getByRole('button', { name: 'Save as CSV' }));
  await waitFor(() => expect(viewer.saveCodeTable).toHaveBeenCalledOnce());
  expect(viewer.saveCodeTable.mock.calls[0]![0]).toMatchObject({
    destination: '/Scans',
    name: 'Codes.csv',
    csv: expect.stringContaining('"\'=1+1"'),
  });
  // what was read is never saved with the workspace
  expect(JSON.stringify(getState().saved)).not.toContain('example.com');
});

it('is a person’s command, for images and PDFs or one folder', () => {
  const openCodes = vi.fn();
  const [command] = codeCommands({ openCodes });
  const context = (selection: FileEntry[], directory?: string) =>
    ({ selection, directory, paneID: 'folder' }) as unknown as CommandContext;
  const folder = codeEntry('Inside', { directory: true, kind: 'directory' });
  expect(command!.humanOnly).toBe(true);
  expect(command!.when(context([codeEntry('a.txt')]))).toBe(false);
  expect(command!.when(context([folder, folder]))).toBe(false);
  expect(command!.when(context([codeEntry('a.png')]))).toBe(true);
  void command!.run(context([folder]));
  expect(openCodes).toHaveBeenLastCalledWith('/Scans/Inside', undefined, 'folder');
  void command!.run(context([], '/Scans'));
  expect(openCodes).toHaveBeenLastCalledWith('/Scans', undefined, 'folder');
});
