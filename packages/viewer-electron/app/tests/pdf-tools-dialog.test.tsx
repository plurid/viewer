// @vitest-environment jsdom
import { temporalIdentity } from '../src/domain/files/item-identity';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { FileEntry, ViewerAPI, OperationJob } from '../src/domain/contracts';
import { mockElementBox } from './support/layout';
import { PDFToolsDialog } from '../src/renderer/pdf-tools/PDFToolsDialog';
import { flushState, initialize, receiveJob } from '../src/renderer/state/store';
vi.mock('../src/renderer/workspace/context', () => ({
  useWorkspace: () => ({ openPath: vi.fn() }),
}));
vi.mock('../src/renderer/pdf-tools/PDFPagePreview', () => ({
  PDFPagePreview: () => <div>Page preview</div>,
}));
HTMLDialogElement.prototype.showModal ??= function () {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close ??= function () {
  this.removeAttribute('open');
};
afterEach(async () => {
  cleanup();
  await flushState(false);
  vi.restoreAllMocks();
});
const files = ['First.pdf', 'Second.pdf'].map(
  (name, index) =>
    ({
      name,
      path: '/fixture/' + name,
      parent: '/fixture',
      extension: 'pdf',
      mime: 'application/pdf',
      kind: 'file',
      directory: false,
      size: 100,
      identity: String(index),
      modified: 1,
      created: 1,
      hidden: false,
    }) as FileEntry,
);
function setup(operate: ViewerAPI['operate'], failInitial = false) {
  Object.assign(window, {
    viewer: {
      operate,
      cancelJob: vi.fn(async () => {}),
      choosePDFs: vi.fn(async () => [files[1]!.path]),
      stat: vi.fn(async () => files[1]),
      pdfInspect: vi.fn(async (file: string) => {
        if (failInitial && file === files[0]!.path) throw new Error('Unreadable file');
        return {
          pages: file.endsWith('First.pdf') ? 3 : 2,
          version: { identity: temporalIdentity(file), modified: 7, size: 100 },
        };
      }),
      save: vi.fn(async () => {}),
    },
  });
  initialize({ home: '/fixture', platform: 'darwin', state: null, locations: [], openPaths: [] });
  render(<PDFToolsDialog files={files} onClose={vi.fn()} />);
}
it('selects and previews the first added PDF when the initial document failed', async () => {
  const operate = vi.fn<ViewerAPI['operate']>(async () => 'export-job');
  setup(operate, true);
  await screen.findByText('No PDF pages loaded');
  fireEvent.click(screen.getByRole('button', { name: 'Add PDFs…' }));
  await screen.findByText('Page preview');
  expect((screen.getByLabelText('PDF page range') as HTMLInputElement).value).toBe('1-2');
  fireEvent.click(screen.getByRole('button', { name: 'Save PDF' }));
  await waitFor(() => expect(operate.mock.calls[0]?.[0].sources).toEqual([files[1]!.path]));
});
it('submits the reordered extraction with source versions from inspection and one combined PDF output', async () => {
  const operate = vi.fn<ViewerAPI['operate']>(async () => 'export-job');
  setup(operate);
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Save PDF' }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  fireEvent.change(screen.getByLabelText('PDF page range'), { target: { value: '3-2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply Range' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save PDF' }));
  await waitFor(() => expect(operate).toHaveBeenCalledOnce());
  expect(operate.mock.calls[0]![0]).toMatchObject({
    sources: files.map((file) => file.path),
    name: 'Merged.pdf',
    transform: {
      kind: 'pdf-pages',
      pages: [
        { source: 0, page: 3, rotate: 0 },
        { source: 0, page: 2, rotate: 0 },
        { source: 1, page: 1, rotate: 0 },
        { source: 1, page: 2, rotate: 0 },
      ],
    },
    expectedSources: files.map((file) => ({
      path: file.path,
      version: { identity: temporalIdentity(file.path), modified: 7, size: 100 },
    })),
  });
});
it('keeps a rotation when the adjacent move is dispatched before the next render', async () => {
  mockElementBox(420, 230);
  const operate = vi.fn<ViewerAPI['operate']>(async () => 'export-job');
  setup(operate);
  await screen.findByText('Page preview');
  const rotate = screen.getByRole('button', { name: 'Rotate page clockwise' });
  const down = screen.getByRole('button', { name: 'Move page down' });
  act(() => {
    rotate.click();
    down.click();
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save PDF' }));
  await waitFor(() => expect(operate).toHaveBeenCalledOnce());
  const plan = operate.mock.calls[0]![0].transform;
  expect(plan?.kind === 'pdf-pages' && plan.pages[1]).toEqual({ source: 0, page: 1, rotate: 90 });
});

it('drags a rotated page across PDFs, preserving its selection and ignoring outside drops', async () => {
  mockElementBox(420, 230);
  const operate = vi.fn<ViewerAPI['operate']>(async () => 'export-job');
  setup(operate);
  const pages = () => screen.getAllByRole('listitem');
  const first = (await screen.findAllByRole('listitem'))[0]!;
  const last = pages().at(-1)!;
  const transfer = { effectAllowed: 'none', setData: vi.fn(), dropEffect: 'none' };
  fireEvent.click(screen.getByRole('button', { name: 'Rotate page clockwise' }));
  fireEvent.drop(last, { dataTransfer: transfer });
  expect(pages()[0]).toBe(first);
  expect(first.draggable).toBe(true);
  fireEvent.dragStart(first, { dataTransfer: transfer });
  fireEvent.dragOver(last, { dataTransfer: transfer });
  expect(last.getAttribute('data-insert')).toBe('after');
  fireEvent.drop(last, { dataTransfer: transfer });
  expect(pages().at(-1)).toBe(first);
  expect(first.querySelector('button')!.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Save PDF' }));
  await waitFor(() =>
    expect(operate.mock.calls[0]?.[0].transform).toMatchObject({
      pages: [
        { source: 0, page: 2, rotate: 0 },
        { source: 0, page: 3, rotate: 0 },
        { source: 1, page: 1, rotate: 0 },
        { source: 1, page: 2, rotate: 0 },
        { source: 0, page: 1, rotate: 90 },
      ],
    }),
  );
});

it('cancels a split job admitted after Cancel and stops admitting the remaining pages', async () => {
  let admitted!: (id: string) => void;
  const operate = vi.fn<ViewerAPI['operate']>(
    () =>
      new Promise((resolve) => {
        admitted = resolve;
      }),
  );
  setup(operate);
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Save PDF' }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  fireEvent.click(screen.getByLabelText('Save each included page separately'));
  fireEvent.click(screen.getByRole('button', { name: 'Split Pages' }));
  await waitFor(() => expect(operate).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole('button', { name: 'Cancel Export' }));
  await act(async () => admitted('late-pdf'));
  await waitFor(() => expect(window.viewer.cancelJob).toHaveBeenCalledWith('late-pdf'));
  expect(operate).toHaveBeenCalledOnce();
});
it('clears the prior saved acknowledgement when the output draft changes', async () => {
  const operate = vi.fn<ViewerAPI['operate']>(async () => 'export-job');
  setup(operate);
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Save PDF' }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Save PDF' }));
  await waitFor(() => expect(operate).toHaveBeenCalledOnce());
  await act(async () => {
    receiveJob({
      id: 'export-job',
      revision: 1,
      kind: 'convert',
      status: 'completed',
      sources: files.map((file) => file.path),
      completed: [{ source: '', destination: '/fixture/Merged.pdf' }],
      errors: [],
      itemsTotal: 1,
      itemsDone: 1,
      bytesDone: 0,
      bytesTotal: 0,
      errorCount: 0,
      undoable: false,
    } satisfies OperationJob);
  });
  await screen.findByText('1 PDF saved');
  fireEvent.change(screen.getByLabelText(/^File name:/), { target: { value: 'Another' } });
  await waitFor(() => expect(screen.queryByText('1 PDF saved')).toBeNull());
  expect(screen.queryByRole('button', { name: 'Open Merged.pdf' })).toBeNull();
});
