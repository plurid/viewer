// @vitest-environment jsdom
import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { FileEntry, ViewerAPI } from '../src/domain/contracts';
import type { OptimizationCandidate } from '../src/domain/operations/optimization-review';
import { OptimizeDialog } from '../src/renderer/media/OptimizeDialog';
import { flushState, getState, initialize, receiveJob } from '../src/renderer/state/store';

vi.mock('../src/renderer/workspace/context', () => ({
  useWorkspace: () => ({ openPath: vi.fn() }),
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
const files = ['png', 'pdf'].map(
  (extension) =>
    ({
      name: 'source.' + extension,
      path: '/fixture/source.' + extension,
      parent: '/fixture',
      extension,
      mime: 'application/octet-stream',
      kind: 'file',
      directory: false,
      size: 8192,
      identity: extension,
      modified: 1,
      created: 1,
      hidden: false,
    }) as FileEntry,
);
const candidate = (file: FileEntry): OptimizationCandidate => ({
  kind: 'prepared',
  id: randomUUID(),
  source: file,
  format: file.extension === 'pdf' ? 'pdf' : 'image',
  inputBytes: 8192,
  outputBytes: 4096,
});
function setup(optimization: ViewerAPI['optimization']) {
  const cancelJob = vi.fn(async () => {});
  Object.assign(window, {
    viewer: {
      optimization,
      cancelJob,
      release: vi.fn(async () => {}),
      onEvent: vi.fn(() => () => {}),
      save: vi.fn(async () => {}),
      stat: vi.fn(async (path) => files.find((file) => file.path === path)!),
    },
  });
  initialize({ home: '/fixture', platform: 'darwin', state: null, locations: [], openPaths: [] });
  return { cancelJob };
}

/** The preparations asked for so far, each with its options. */
const prepared = (optimization: ReturnType<typeof vi.fn<ViewerAPI['optimization']>>) =>
  optimization.mock.calls.flatMap(([request]) => (request.kind === 'prepare' ? [request] : []));
/** Chooses from one of the window's menus, by the label of its row. */
async function choose(label: string, name: RegExp | string) {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label}`) }));
  fireEvent.click(await screen.findByRole('menuitemradio', { name }));
}

it('offers to keep folders only when the selected files are in several', () => {
  setup(vi.fn());
  const view = render(createElement(OptimizeDialog, { files, onClose: vi.fn() }));
  expect(screen.queryByText('Keep the folders')).toBeNull();
  view.unmount();
  const deeper = {
    ...files[1]!,
    path: '/fixture/drawings/source.pdf',
    parent: '/fixture/drawings',
  };
  render(createElement(OptimizeDialog, { files: [files[0]!, deeper], onClose: vi.fn() }));
  expect(screen.getByText('Keep the folders')).toBeTruthy();
  expect(screen.getByText('Copies go into the same folders as in fixture.')).toBeTruthy();
});

it('shows only what applies: a picture has no scans, and quality waits for a size limit', async () => {
  setup(vi.fn());
  render(createElement(OptimizeDialog, { files: [files[0]!], onClose: vi.fn() }));
  const labels = () =>
    [...document.querySelectorAll('.optimize-options > .row > span:first-child')].map(
      (label) => label.firstChild?.textContent,
    );
  expect(labels()).toEqual(['Compression', 'Longest side', 'Size limit', 'Save in']);
  await choose('Size limit', '500 KB');
  expect(labels()).toEqual([
    'Compression',
    'Longest side',
    'Size limit',
    'Lowest quality',
    'Save in',
  ]);
  await choose('Compression', 'Lossless');
  expect(labels()).toEqual(['Compression', 'Size limit', 'Save in']);
});

it('makes the copy as it opens, says what it comes to, and saves it', async () => {
  const optimization = vi.fn<ViewerAPI['optimization']>(async (request) => {
    if (request.kind === 'prepare') return candidate(files[0]!);
    if (request.kind === 'export') return { kind: 'exported', jobs: ['export'], failures: [] };
  });
  setup(optimization);
  render(createElement(OptimizeDialog, { files: [files[0]!], onClose: vi.fn() }));
  const result = screen.getByRole('status', { name: 'Result' });
  await waitFor(() => expect(result.dataset.outcome).toBe('smaller'));
  expect(result.textContent).toContain('8.2 KB → 4.1 KB');
  expect(result.textContent).toContain('50% smaller');
  expect(prepared(optimization)).toHaveLength(1);
  // one file needs no table and no box to tick
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Save Smaller Copy' }));
  await waitFor(() =>
    expect(optimization).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'export', destination: '/fixture' }),
    ),
  );
});

it('says so when no smaller copy can be made, and offers none to save', async () => {
  setup(
    vi.fn<ViewerAPI['optimization']>(async (request) =>
      request.kind === 'prepare' ? { ...candidate(files[0]!), outputBytes: 9000 } : undefined,
    ),
  );
  render(createElement(OptimizeDialog, { files: [files[0]!], onClose: vi.fn() }));
  await screen.findByText('Already as small as it gets');
  expect(screen.getByRole('button', { name: 'Save Smaller Copy' })).toHaveProperty(
    'disabled',
    true,
  );
});

it('makes the copy again after a change, once for a run of them', async () => {
  const optimization = vi.fn<ViewerAPI['optimization']>(async (request) =>
    request.kind === 'prepare' ? candidate(files[0]!) : undefined,
  );
  setup(optimization);
  render(createElement(OptimizeDialog, { files: [files[0]!], onClose: vi.fn() }));
  await waitFor(() => expect(prepared(optimization)).toHaveLength(1));
  await choose('Compression', 'Smaller');
  await choose('Longest side', '1,600 px');
  await waitFor(() => expect(prepared(optimization)).toHaveLength(2));
  expect(prepared(optimization)[1]!.options).toStrictEqual({ preset: 'small', maximum: 1600 });
});

it('releases a candidate arriving after cancellation and never starts the next file', async () => {
  let admit!: (value: OptimizationCandidate) => void;
  const optimization = vi.fn<ViewerAPI['optimization']>(async (request) =>
    request.kind === 'prepare'
      ? new Promise((resolve) => {
          admit = resolve;
        })
      : undefined,
  );
  setup(optimization);
  render(createElement(OptimizeDialog, { files, onClose: vi.fn() }));
  await waitFor(() => expect(prepared(optimization)).toHaveLength(1));
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  const late = candidate(files[0]!);
  await act(async () => admit(late));
  await waitFor(() =>
    expect(optimization).toHaveBeenCalledWith({ kind: 'release', ids: [late.id] }),
  );
  expect(prepared(optimization)).toHaveLength(1);
  // what is left can go on from there
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await waitFor(() => expect(prepared(optimization)).toHaveLength(2));
});

it('cancels jobs admitted after an export cancellation', async () => {
  let admit!: (value: { kind: 'exported'; jobs: string[]; failures: [] }) => void;
  const optimization = vi.fn<ViewerAPI['optimization']>(async (request) => {
    if (request.kind === 'prepare')
      return candidate(files.find((file) => file.path === request.source)!);
    if (request.kind === 'export')
      return new Promise((resolve) => {
        admit = resolve;
      });
  });
  const { cancelJob } = setup(optimization);
  render(createElement(OptimizeDialog, { files, onClose: vi.fn() }));
  fireEvent.click(await screen.findByRole('button', { name: 'Save 2 Smaller Copies' }));
  await waitFor(() =>
    expect(optimization.mock.calls.some(([request]) => request.kind === 'export')).toBe(true),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  await act(async () => admit({ kind: 'exported', jobs: ['late-admission'], failures: [] }));
  await waitFor(() => expect(cancelJob).toHaveBeenCalledWith('late-admission'));
});

it('reads a file as saved when another file of its export failed', async () => {
  const optimization = vi.fn<ViewerAPI['optimization']>(async (request) => {
    if (request.kind === 'prepare')
      return candidate(files.find((file) => file.path === request.source)!);
    if (request.kind === 'export') return { kind: 'exported', jobs: ['export'], failures: [] };
  });
  setup(optimization);
  render(createElement(OptimizeDialog, { files, onClose: vi.fn() }));
  fireEvent.click(await screen.findByRole('button', { name: 'Save 2 Smaller Copies' }));
  await waitFor(() =>
    expect(optimization.mock.calls.some(([request]) => request.kind === 'export')).toBe(true),
  );
  const [image, pdf] = files as [FileEntry, FileEntry];
  // A job in which any item failed has failed, beside the copy it saved.
  act(() =>
    receiveJob({
      id: 'export',
      revision: 1,
      kind: 'convert',
      status: 'failed',
      sources: [image.path, pdf.path],
      bytesDone: 0,
      bytesTotal: 0,
      itemsDone: 2,
      itemsTotal: 2,
      completed: [
        {
          source: image.path,
          destination: '/fixture/Optimized/source.png',
          inputBytes: 8192,
          outputBytes: 4096,
          optimized: true,
        },
      ],
      errors: [{ path: pdf.path, message: 'Generated encoder failure' }],
      errorCount: 1,
      undoable: true,
    }),
  );
  const result = (file: FileEntry) =>
    document.querySelector(`[data-optimization-file="${file.name}"] td:nth-child(5)`)?.textContent;
  await waitFor(() => expect(result(image)).toBe('Saved'));
  expect(result(pdf)).toBe('Generated encoder failure');
});

it('prepares with a typed number, held to its range once, when it is applied', async () => {
  const optimization = vi.fn<ViewerAPI['optimization']>(async (request) =>
    request.kind === 'prepare' ? candidate(files[1]!) : undefined,
  );
  setup(optimization);
  render(
    createElement(OptimizeDialog, {
      files: [files[1]!],
      initial: 'pdf-for-email',
      onClose: vi.fn(),
    }),
  );
  await waitFor(() => expect(prepared(optimization)).toHaveLength(1));
  await choose('Scanned pages', 'Other…');
  const input = screen.getByLabelText('Longest side of a scan in pixels') as HTMLInputElement;
  for (const value of ['', '1', '18', '180', '1800']) {
    fireEvent.change(input, { target: { value } });
    expect(input.value).toBe(value);
  }
  // a value past the limit is held to it once, when it is applied, not at each digit
  fireEvent.change(input, { target: { value: '9000' } });
  fireEvent.blur(input);
  expect(input.value).toBe('8192');
  fireEvent.change(input, { target: { value: '1800' } });
  fireEvent.blur(input);
  await waitFor(() =>
    expect(prepared(optimization).at(-1)!.options).toMatchObject({ pdfImages: { maximum: 1800 } }),
  );
});

it('saves the copy that was shown when a number is still being typed', async () => {
  let admit!: (value: Awaited<ReturnType<ViewerAPI['optimization']>>) => void;
  const optimization = vi.fn<ViewerAPI['optimization']>(async (request) => {
    if (request.kind === 'prepare') return candidate(files[0]!);
    if (request.kind === 'export') return new Promise((resolve) => (admit = resolve));
  });
  setup(optimization);
  render(createElement(OptimizeDialog, { files: [files[0]!], onClose() {} }));
  await choose('Longest side', 'Other…');
  const save = screen.getByRole('button', { name: 'Save Smaller Copy' }) as HTMLButtonElement;
  await waitFor(() => expect(save.disabled).toBe(false));
  const edge = screen.getByLabelText('Longest side in pixels');
  const before = prepared(optimization).length;

  fireEvent.change(edge, { target: { value: '1600' } });
  fireEvent.click(save);
  // the field turns off while the copy is saved, and so loses focus with its draft
  fireEvent.blur(edge);
  await act(async () => admit({ kind: 'exported', jobs: ['save'], failures: [] }));

  const kinds = optimization.mock.calls.map(([request]) => request.kind);
  expect(kinds).toContain('export');
  expect(kinds.slice(kinds.indexOf('export'))).not.toContain('release');
  expect(prepared(optimization)).toHaveLength(before);
});

it('keeps a typed size limit through Lossless, which leaves it out, and restores it after', async () => {
  const optimization = vi.fn<ViewerAPI['optimization']>(async (request) =>
    request.kind === 'prepare' ? candidate(files[0]!) : undefined,
  );
  setup(optimization);
  render(createElement(OptimizeDialog, { files: [files[0]!], onClose: vi.fn() }));
  await choose('Longest side', 'Other…');
  const edge = screen.getByLabelText('Longest side in pixels') as HTMLInputElement;
  fireEvent.change(edge, { target: { value: '3000' } });
  fireEvent.blur(edge);

  // Lossless keeps every pixel: the limit is not there and not sent
  await choose('Compression', 'Lossless');
  expect(screen.queryByLabelText('Longest side in pixels')).toBeNull();
  await waitFor(() =>
    expect(prepared(optimization).at(-1)!.options).toStrictEqual({ preset: 'lossless' }),
  );

  // another preset brings back the limit as typed, not a default
  await choose('Compression', 'Balanced');
  expect((screen.getByLabelText('Longest side in pixels') as HTMLInputElement).value).toBe('3000');
});

it('leaves an unmet target unselected and retries only the chosen file', async () => {
  let fail = true;
  const optimization = vi.fn<ViewerAPI['optimization']>(async (request) => {
    if (request.kind !== 'prepare') return;
    const file = files.find((file) => file.path === request.source)!;
    if (file.extension === 'pdf' && fail) throw new Error('Temporary processor failure');
    const value = candidate(file);
    if (file.extension === 'png')
      value.targetSize = { bytes: 1024, met: false, attempts: 2, quality: 60 };
    return value;
  });
  setup(optimization);
  render(createElement(OptimizeDialog, { files, onClose: vi.fn() }));
  await screen.findByText('Temporary processor failure');
  expect(
    (screen.getByRole('checkbox', { name: 'Save source.png' }) as HTMLInputElement).checked,
  ).toBe(false);
  expect(screen.getByText('Still over 1 KB, at quality 60')).toBeTruthy();
  fail = false;
  const row = screen.getByText('Temporary processor failure').closest('tr')!;
  fireEvent.click(
    [...row.querySelectorAll('button')].find((button) => button.textContent === 'Try Again')!,
  );
  await waitFor(() => expect(prepared(optimization)).toHaveLength(3));
  expect(prepared(optimization).at(-1)).toMatchObject({ source: files[1]!.path });
  await waitFor(() =>
    expect(
      (screen.getByRole('checkbox', { name: 'Save source.pdf' }) as HTMLInputElement).checked,
    ).toBe(true),
  );
});

it('saves reusable settings without storing selected files or output folders', async () => {
  setup(vi.fn(async () => undefined));
  const settingsPatch = vi.fn<ViewerAPI['settingsPatch']>(async (patches) => ({
    ...getState().settings,
    revision: getState().settings.revision + 1,
    settings: { ...getState().settings.settings, optimizationRecipes: patches[0]!.value as never },
  }));
  Object.assign(window.viewer, { settingsPatch });
  render(createElement(OptimizeDialog, { files, onClose: vi.fn() }));
  await choose('Size limit', '2 MB');
  fireEvent.click(screen.getByRole('button', { name: /^Recipe/ }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Save These Options as a Recipe…' }));
  fireEvent.change(screen.getByLabelText('Recipe name'), {
    target: { value: 'Email under 2 MB' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(settingsPatch).toHaveBeenCalledOnce());
  const saved = settingsPatch.mock.calls[0]![0][0]!.value;
  expect(saved).toMatchObject([
    { name: 'Email under 2 MB', options: { targetSize: { bytes: 2_000_000 } } },
  ]);
  expect(JSON.stringify(saved)).not.toContain('/fixture');
});
