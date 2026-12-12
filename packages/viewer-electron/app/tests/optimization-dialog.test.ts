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

it('offers a folder structure only when the selected files have one', () => {
  setup(vi.fn());
  const view = render(createElement(OptimizeDialog, { files, onClose: vi.fn() }));
  expect(screen.queryByText(/^Keep folders relative/)).toBeNull();
  view.unmount();
  const deeper = {
    ...files[1]!,
    path: '/fixture/drawings/source.pdf',
    parent: '/fixture/drawings',
  };
  render(createElement(OptimizeDialog, { files: [files[0]!, deeper], onClose: vi.fn() }));
  expect(screen.getByText('Keep folders relative to fixture')).toBeTruthy();
});

it('keeps one section open and returns to its summary before closing Optimize', async () => {
  setup(vi.fn());
  const onClose = vi.fn();
  render(createElement(OptimizeDialog, { files, onClose }));
  const quality = screen.getByText('Quality and dimensions');
  const recipes = screen.getByText('Saved batch recipes');
  fireEvent.click(quality);
  await waitFor(() => expect(quality.closest('details')?.open).toBe(true));
  fireEvent.click(recipes);
  await waitFor(() => expect(quality.closest('details')?.open).toBe(false));
  const name = screen.getByLabelText('Recipe name');
  name.focus();
  fireEvent.keyDown(name, { key: 'Escape' });
  expect(recipes.closest('details')?.open).toBe(false);
  expect(document.activeElement).toBe(recipes);
  expect(onClose).not.toHaveBeenCalled();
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
  fireEvent.click(screen.getByRole('button', { name: 'Prepare candidates' }));
  await waitFor(() =>
    expect(optimization.mock.calls.filter(([request]) => request.kind === 'prepare')).toHaveLength(
      1,
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Cancel Optimization' }));
  const late = candidate(files[0]!);
  await act(async () => admit(late));
  await waitFor(() =>
    expect(optimization).toHaveBeenCalledWith({ kind: 'release', ids: [late.id] }),
  );
  expect(optimization.mock.calls.filter(([request]) => request.kind === 'prepare')).toHaveLength(1);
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
  fireEvent.click(screen.getByRole('button', { name: 'Prepare candidates' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Save 2 smaller copies' }));
  await waitFor(() =>
    expect(optimization.mock.calls.some(([request]) => request.kind === 'export')).toBe(true),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Cancel Optimization' }));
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
  fireEvent.click(screen.getByRole('button', { name: 'Prepare candidates' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Save 2 smaller copies' }));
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

it('uses the focused numeric draft when a button is activated without moving focus', async () => {
  const optimization = vi.fn<ViewerAPI['optimization']>(async (request) =>
    request.kind === 'prepare' ? candidate(files[1]!) : undefined,
  );
  setup(optimization);
  render(createElement(OptimizeDialog, { files: [files[1]!], onClose: vi.fn() }));
  fireEvent.click(screen.getByText('Quality and dimensions'));
  fireEvent.click(screen.getByLabelText('Recompress scanned images'));
  const input = screen.getByLabelText('PDF maximum image edge');
  input.focus();
  fireEvent.change(input, { target: { value: '1600' } });
  fireEvent.click(screen.getByRole('button', { name: 'Prepare candidates' }));
  await screen.findByRole('button', { name: 'Save 1 smaller copy' });
  expect(optimization).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: 'prepare',
      options: { preset: 'balanced', pdfImages: { maximum: 1600 } },
    }),
  );
});

it('preserves digit-by-digit entry, clamps once when applied and prepares with it', async () => {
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
  fireEvent.click(screen.getByText('Quality and dimensions'));
  const input = screen.getByLabelText('PDF maximum image edge') as HTMLInputElement;
  for (const value of ['', '1', '16', '160', '1600']) {
    fireEvent.change(input, { target: { value } });
    expect(input.value).toBe(value);
  }
  // a value past the limit is held to it once, when it is applied, not at each digit
  fireEvent.change(input, { target: { value: '9000' } });
  fireEvent.blur(input);
  expect(input.value).toBe('8192');
  expect(optimization).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: '1600' } });
  fireEvent.blur(input);
  fireEvent.click(screen.getByRole('button', { name: 'Prepare candidates' }));
  await waitFor(() =>
    expect(optimization).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'prepare',
        options: expect.objectContaining({ pdfImages: { maximum: 1600 } }),
      }),
    ),
  );
});

it('keeps a typed size limit through Lossless, which leaves it out, and restores it after', async () => {
  const optimization = vi.fn<ViewerAPI['optimization']>(async (request) =>
    request.kind === 'prepare' ? candidate(files[0]!) : undefined,
  );
  setup(optimization);
  render(createElement(OptimizeDialog, { files: [files[0]!], onClose: vi.fn() }));
  fireEvent.click(screen.getByText('Quality and dimensions'));
  const limit = () =>
    screen.getByRole('checkbox', { name: 'Limit image dimensions' }) as HTMLInputElement;
  const preset = () => screen.getByRole('button', { name: /^Optimization preset/ });
  const choose = async (name: RegExp) => {
    fireEvent.click(preset());
    fireEvent.click(await screen.findByRole('menuitemradio', { name }));
  };
  fireEvent.click(limit());
  const edge = screen.getByLabelText('Maximum image edge') as HTMLInputElement;
  fireEvent.change(edge, { target: { value: '3000' } });
  fireEvent.blur(edge);

  await choose(/^Lossless/);
  // Lossless keeps every pixel: the limit shows off and is not sent
  expect(limit().checked).toBe(false);
  expect(limit().disabled).toBe(true);
  expect(screen.queryByLabelText('Maximum image edge')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Prepare candidates' }));
  await waitFor(() => expect(preset()).toHaveProperty('disabled', false));
  const request = optimization.mock.calls
    .map(([value]) => value)
    .find((value) => value.kind === 'prepare');
  expect(request && 'options' in request ? request.options : undefined).toStrictEqual({
    preset: 'lossless',
  });

  // another preset brings back the limit as typed, not a default
  await choose(/^Balanced/);
  expect(limit().checked).toBe(true);
  expect((screen.getByLabelText('Maximum image edge') as HTMLInputElement).value).toBe('3000');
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
  fireEvent.click(screen.getByRole('button', { name: 'Prepare candidates' }));
  await screen.findByText('Temporary processor failure');
  expect(
    (screen.getByRole('checkbox', { name: 'Save source.png' }) as HTMLInputElement).checked,
  ).toBe(false);
  expect(screen.getByText(/Target not met/)).toBeTruthy();
  fail = false;
  const row = screen.getByText('Temporary processor failure').closest('tr')!;
  fireEvent.click(
    [...row.querySelectorAll('button')].find((button) => button.textContent === 'Try Again')!,
  );
  await waitFor(() =>
    expect(optimization.mock.calls.filter(([request]) => request.kind === 'prepare')).toHaveLength(
      3,
    ),
  );
  expect(
    optimization.mock.calls.filter(([request]) => request.kind === 'prepare').at(-1)![0],
  ).toMatchObject({ source: files[1]!.path });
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
  fireEvent.click(screen.getByRole('checkbox', { name: 'Target size per file' }));
  fireEvent.click(screen.getByText('Saved batch recipes'));
  fireEvent.change(screen.getByLabelText('Optimization recipe name'), {
    target: { value: 'Email under 2 MB' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save Recipe' }));
  await waitFor(() => expect(settingsPatch).toHaveBeenCalledOnce());
  const saved = settingsPatch.mock.calls[0]![0][0]!.value;
  expect(saved).toMatchObject([
    { name: 'Email under 2 MB', options: { targetSize: { bytes: 2_000_000 } } },
  ]);
  expect(JSON.stringify(saved)).not.toContain('/fixture');
});
