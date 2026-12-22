// @vitest-environment jsdom
/**
 * SHOW CODES: the QR codes and barcodes in a picture are read when the person asks, outlined and
 * numbered over the picture and listed beside it. A password stays masked until asked for, and
 * nothing is opened by being read.
 */
import { labelOf } from '@tests/command-label';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { FileEntry } from '@/domain/contracts';
import type { CodeCorners, FoundCodes } from '@/domain/barcodes/found';
import { foundCodes } from '@/domain/barcodes/found';
import type { PreviewCommand, PreviewContext } from '@/renderer/previews/contracts';
import ImagePreview from '@/renderer/previews/modules/ImagePreview';
import { getState, initialize } from '@/renderer/state/store';
import { update } from '@/renderer/state/core';
import { PreviewFrameFixture } from './support/preview-frame';

const entry: FileEntry = {
  path: '/fixtures/Labels.png',
  parent: '/fixtures',
  name: 'Labels.png',
  extension: 'png',
  mime: 'image/png',
  kind: 'file',
  directory: false,
  size: 48_000,
  created: 1,
  modified: 2,
  hidden: false,
  identity: 'Labels.png',
};
const square = (left: number, top: number, side = 0.2): CodeCorners => [
  [left, top],
  [left + side, top],
  [left + side, top + side],
  [left, top + side],
];
const labels = foundCodes({ width: 1200, height: 800 }, [
  { symbology: 'QR', corners: square(0.1, 0.1), text: 'https://example.com/field-notes' },
  { symbology: 'QR', corners: square(0.6, 0.1), text: 'WIFI:T:WPA;S:Field office;P:tr0ub4dor&3;;' },
  { symbology: 'EAN13', corners: square(0.1, 0.6), text: '9780306406157' },
  { symbology: 'QR', corners: square(0.6, 0.6), text: 'https://ana:secret@example.com/' },
]);

let registered: PreviewCommand[] = [];
const command = (id: string) => registered.find((item) => item.id === id);
const imageCodes = vi.fn(async (_id: string, _requestID: string): Promise<FoundCodes> => labels);
const cancelDocument = vi.fn(async (_id: string, _requestID: string) => {});
const clipboardWriteText = vi.fn(async (_text: string) => {});
const openAddress = vi.fn(async (_address: string) => {});
const context = (more: Partial<PreviewContext> = {}) =>
  ({
    resource: { id: 'picture', url: 'viewer-resource://picture', entry },
    active: true,
    interactive: true,
    look: 'dark',
    signal: new AbortController().signal,
    state: { get: () => undefined, set: () => {} },
    commands: {
      register: (commands: readonly PreviewCommand[]) => {
        registered = [...commands];
        return () => {};
      },
    },
    services: { thumbnail: vi.fn(), imageCodes, cancelDocument },
    ...more,
  }) as unknown as PreviewContext;
const show = (value: PreviewContext = context()) => {
  const view = render(
    <PreviewFrameFixture>
      <ImagePreview {...value} />
    </PreviewFrameFixture>,
  );
  const image = view.container.querySelector('img')!;
  Object.defineProperty(image, 'naturalWidth', { value: 1200, configurable: true });
  Object.defineProperty(image, 'naturalHeight', { value: 800, configurable: true });
  fireEvent.load(image);
  return view;
};
const toggle = () => act(() => void command('image-codes')!.run());
const list = () => screen.getByRole('complementary', { name: 'Codes in this picture' });
const rows = () => within(list()).getAllByRole('listitem');

beforeEach(() => {
  registered = [];
  imageCodes.mockReset();
  imageCodes.mockResolvedValue(labels);
  cancelDocument.mockClear();
  clipboardWriteText.mockClear();
  openAddress.mockClear();
  Object.assign(window, {
    viewer: { onEvent: () => () => {}, clipboardWriteText, openAddress },
  });
  initialize({ home: '/Users/a', platform: 'darwin', state: null, locations: [], openPaths: [] });
  HTMLElement.prototype.setPointerCapture = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  // jsdom lays nothing out: the stage is 640 × 440 and the picture laid out 600 × 400
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.matches('.image-stage') ? 640 : this.matches('img') ? 600 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.matches('.image-stage') ? 440 : this.matches('img') ? 400 : 0;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Show Codes', () => {
  it('is a command and a toolbar button of a whole picture on a Mac, and reads nothing until asked', () => {
    show();
    expect(command('image-codes')).toMatchObject({ available: true });
    expect(labelOf(command('image-codes'))).toBe('Show Codes');
    const button = screen.getByRole('button', { name: 'Show codes' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.closest('[data-header-item]')!.getAttribute('data-header-item')).toBe('codes');
    expect(imageCodes).not.toHaveBeenCalled();
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('is not offered for one frame of a picture, off a Mac, or where nothing reads codes', () => {
    show(context({ imagePart: { kind: 'frame', index: 2 } } as Partial<PreviewContext>));
    expect(command('image-codes')).toBeUndefined();
    cleanup();
    show(context({ services: { thumbnail: vi.fn(), cancelDocument } as never }));
    expect(command('image-codes')).toBeUndefined();
    expect(screen.queryByRole('button', { name: 'Show codes' })).toBeNull();
    cleanup();
    const state = getState();
    update({ ...state, bootstrap: { ...state.bootstrap, platform: 'linux' } });
    show();
    expect(command('image-codes')).toBeUndefined();
  });

  it('leaves the toolbar of a plane’s Essential header as it was, the command still there', () => {
    show(context({ toolbar: 'essential' } as Partial<PreviewContext>));
    expect(screen.queryByRole('button', { name: 'Show codes' })).toBeNull();
    expect(labelOf(command('image-codes'))).toBe('Show Codes');
  });

  it('reads the picture once, then lists each code under its number with what it holds', async () => {
    let answer: (found: FoundCodes) => void = () => {};
    imageCodes.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    show();
    toggle();
    expect(within(list()).getByRole('status').textContent).toBe('Reading codes…');
    expect(imageCodes).toHaveBeenCalledExactlyOnceWith('picture', expect.any(String));
    expect(labelOf(command('image-codes'))).toBe('Hide Codes');
    expect(screen.getByRole('button', { name: 'Hide codes' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    await act(async () => answer(labels));
    expect(within(list()).getByText('4 codes')).toBeDefined();
    expect(
      rows().map((row) => [
        row.querySelector('.code-number')!.textContent,
        row.querySelector('strong')!.textContent,
        row.querySelector('.image-code-head > .muted')!.textContent,
        row.querySelector('.image-code-summary')!.textContent,
      ]),
    ).toEqual([
      ['1', 'Web link', 'QR code', 'example.com/field-notes'],
      ['2', 'Wi-Fi network', 'QR code', 'Field office'],
      ['3', 'Product code', 'EAN-13', 'ISBN 9780306406157'],
      ['4', 'Web link', 'QR code', 'example.com'],
    ]);
    const facts = [...rows()[0]!.querySelectorAll('dl > div')].map((item) => [
      item.querySelector('dt')!.textContent,
      item.querySelector('dd')!.textContent,
    ]);
    expect(facts).toContainEqual(['Address', 'https://example.com/field-notes']);
    expect(facts).toContainEqual(['Host', 'example.com']);
  });

  it('outlines each code where it is in the picture, its number at its first corner, upright when the view turns', async () => {
    const view = show();
    toggle();
    await waitFor(() => expect(rows()).toHaveLength(4));
    const overlay = view.container.querySelector<HTMLElement>('.image-codes-overlay')!;
    expect([overlay.style.width, overlay.style.height]).toEqual(['600px', '400px']);
    expect(overlay.style.transform).toBe(
      'translate(-50%, -50%) ' + view.container.querySelector('img')!.style.transform,
    );
    const outlines = [...overlay.querySelectorAll('polygon')];
    expect(outlines.map((outline) => outline.getAttribute('points'))).toEqual(
      labels.codes.map((code) => code.corners.map(([x, y]) => `${x},${y}`).join(' ')),
    );
    const numbers = [...overlay.querySelectorAll<HTMLElement>('.code-number')];
    expect(numbers.map((number) => number.textContent)).toEqual(['1', '2', '3', '4']);
    expect([numbers[1]!.style.left, numbers[1]!.style.top]).toEqual(['60%', '10%']);
    expect(numbers[0]!.style.transform).toBe('translate(-50%, -50%) rotate(0deg) scale(1)');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(numbers[0]!.style.transform).toBe('translate(-50%, -50%) rotate(0deg) scale(0.8)');
    fireEvent.click(screen.getByRole('button', { name: 'Fit image' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rotate right' }));
    expect(numbers[0]!.style.transform).toContain('rotate(-90deg)');
    // the overlay never takes the pointer from the picture under it
    expect(overlay.querySelector('button, a, [tabindex]')).toBeNull();
  });

  it('marks in the picture the code whose row the pointer or the keyboard is on', async () => {
    const view = show();
    toggle();
    await waitFor(() => expect(rows()).toHaveLength(4));
    const current = () =>
      [...view.container.querySelectorAll('.image-codes-overlay polygon')].map((outline) =>
        outline.hasAttribute('data-current'),
      );
    expect(current()).toEqual([false, false, false, false]);
    fireEvent.pointerEnter(rows()[2]!);
    expect(current()).toEqual([false, false, true, false]);
    fireEvent.pointerLeave(rows()[2]!);
    fireEvent.focus(within(rows()[0]!).getByRole('button', { name: 'Copy' }));
    expect(current()).toEqual([true, false, false, false]);
  });

  it('masks a password until Show, and copies it only by its own Copy', async () => {
    show();
    toggle();
    await waitFor(() => expect(rows()).toHaveLength(4));
    const wifi = rows()[1]!;
    expect(wifi.textContent).not.toContain('tr0ub4dor&3');
    expect(wifi.textContent).toContain('••••••••');
    const [ownCopy, wholeCopy] = within(wifi).getAllByRole('button', { name: 'Copy' });
    fireEvent.click(wholeCopy!);
    await waitFor(() => expect(clipboardWriteText).toHaveBeenCalledOnce());
    expect(clipboardWriteText.mock.calls[0]![0]).toBe('Network name: Field office\nSecurity: WPA');
    fireEvent.click(ownCopy!);
    await waitFor(() => expect(clipboardWriteText).toHaveBeenCalledTimes(2));
    expect(clipboardWriteText.mock.calls[1]![0]).toBe('tr0ub4dor&3');
    fireEvent.click(within(wifi).getByRole('button', { name: 'Show' }));
    expect(wifi.textContent).toContain('tr0ub4dor&3');
    fireEvent.click(within(wifi).getByRole('button', { name: 'Hide' }));
    expect(wifi.textContent).not.toContain('tr0ub4dor&3');
    // a code with no secret copies as it was read
    fireEvent.click(within(rows()[2]!).getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(clipboardWriteText).toHaveBeenCalledTimes(3));
    expect(clipboardWriteText.mock.calls[2]![0]).toBe('9780306406157');
  });

  it('opens an address only when asked, and never one that carries a name and password', async () => {
    show();
    toggle();
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(openAddress).not.toHaveBeenCalled();
    fireEvent.click(within(rows()[0]!).getByRole('button', { name: 'Open in Browser' }));
    expect(openAddress).toHaveBeenCalledExactlyOnceWith('https://example.com/field-notes');
    const guarded = rows()[3]!;
    expect(within(guarded).queryByRole('button', { name: 'Open in Browser' })).toBeNull();
    expect(guarded.querySelector('.image-code-refusal')!.textContent).toMatch(/user name/);
    expect(within(rows()[1]!).queryByRole('button', { name: /Open/ })).toBeNull();
    expect(within(rows()[2]!).queryByRole('button', { name: /Open/ })).toBeNull();
  });

  it('shows what to read before acting on a code', async () => {
    imageCodes.mockResolvedValueOnce(
      foundCodes({ width: 10, height: 10 }, [
        { symbology: 'EAN13', corners: square(0, 0), text: '4006381333932' },
      ]),
    );
    show();
    toggle();
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(within(list()).getByText('1 code')).toBeDefined();
    expect(rows()[0]!.querySelector('.image-code-caution')!.textContent).toBe(
      'The check digit does not match the number.',
    );
  });

  it('says so when the picture holds no code, when more are found than listed, and when reading fails', async () => {
    imageCodes.mockResolvedValueOnce({ width: 10, height: 10, codes: [], truncated: false });
    show();
    toggle();
    await waitFor(() =>
      expect(within(list()).getByRole('status').textContent).toBe(
        'No QR code or barcode was found in this picture.',
      ),
    );
    toggle();
    expect(screen.queryByRole('complementary')).toBeNull();
    imageCodes.mockResolvedValueOnce({ ...labels, truncated: true });
    toggle();
    await waitFor(() =>
      expect(
        within(list()).getByText('The first 64 are listed. The picture holds more.'),
      ).toBeDefined(),
    );
    toggle();
    imageCodes.mockRejectedValueOnce(new Error('The picture could not be read for codes.'));
    toggle();
    await waitFor(() =>
      expect(within(list()).getByRole('alert').textContent).toBe(
        'The picture could not be read for codes.',
      ),
    );
    expect(imageCodes).toHaveBeenCalledTimes(3);
  });

  it('cancels a read still running when the list is hidden, and shows nothing of its late answer', async () => {
    let answer: (found: FoundCodes) => void = () => {};
    imageCodes.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const view = show();
    toggle();
    const requestID = imageCodes.mock.calls[0]![1];
    fireEvent.click(within(list()).getByRole('button', { name: 'Close codes' }));
    expect(cancelDocument).toHaveBeenCalledExactlyOnceWith('picture', requestID);
    await act(async () => answer(labels));
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(view.container.querySelector('.image-codes-overlay')).toBeNull();
    expect(labelOf(command('image-codes'))).toBe('Show Codes');
  });

  it('keeps the picture in place when the list opens: the stage is not made again', async () => {
    const view = show();
    const stage = view.container.querySelector('.image-stage');
    const image = view.container.querySelector('img');
    toggle();
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(view.container.querySelector('.image-stage')).toBe(stage);
    expect(view.container.querySelector('img')).toBe(image);
    expect(stage!.parentElement).toBe(list().parentElement);
  });
});
