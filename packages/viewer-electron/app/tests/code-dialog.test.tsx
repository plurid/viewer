// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FolderPane } from '../src/domain/contracts';
import type { NewCodeRequest } from '../src/domain/barcodes/found';
import { encodeQR } from '../src/domain/barcodes/qr';
import { codePath } from '../src/domain/barcodes/drawing';
import type { FolderActions } from '../src/renderer/commands/folder';
import { folderCommands } from '../src/renderer/commands/folder';
import type { CommandContext } from '../src/renderer/commands/registry';
import { CodeDialog } from '../src/renderer/explorer/CodeDialog';
import { getState, initialize } from '../src/renderer/state/store';
import { update } from '../src/renderer/state/core';

const context = (changes: Partial<CommandContext> = {}): CommandContext => ({
  scope: 'folder',
  workspaceID: 'w',
  selection: [],
  directory: '/Users/a/Projects',
  folder: {} as FolderPane,
  clipboard: null,
  jobs: [],
  ...changes,
});
const createCode = vi.fn(async (_request: NewCodeRequest) => 'job');

beforeEach(() => {
  createCode.mockClear();
  createCode.mockResolvedValue('job');
  Object.assign(window, { viewer: { createCode } });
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
      has: (target, key) => key in target,
    }) as FolderActions,
  ).find((entry) => entry.id === 'new-qr-code')!;

describe('New QR Code…', () => {
  it('is offered where a folder is shown, beside New File…, and opens its dialog', () => {
    const qrCode = vi.fn();
    const entry = command({ qrCode });
    expect([entry.label, entry.group]).toEqual(['New QR Code…', 'Folder']);
    expect(entry.when?.(context())).toBe(true);
    expect(entry.when?.(context({ folder: undefined }))).toBe(false);
    expect(entry.when?.(context({ directory: undefined }))).toBe(false);
    expect(entry.when?.(context({ scope: 'preview' }))).toBe(false);
    void entry.run(context());
    expect(qrCode).toHaveBeenCalledWith(context());
    expect(createCode).not.toHaveBeenCalled();
  });

  it('is not offered off a Mac, where nothing reads the code back, or where no dialog is', () => {
    const state = getState();
    const bare = folderCommands({} as FolderActions).find((entry) => entry.id === 'new-qr-code')!;
    expect(bare.when?.(context())).toBe(false);
    update({ ...state, bootstrap: { ...state.bootstrap, platform: 'linux' } });
    expect(command({ qrCode: vi.fn() }).when?.(context())).toBe(false);
  });
});

describe('the QR code dialog', () => {
  const open = (changes: Partial<CommandContext> = {}) => {
    const onClose = vi.fn();
    const view = render(<CodeDialog context={context(changes)} onClose={onClose} />);
    const field = (name: string) => view.getByRole('textbox', { name }) as HTMLInputElement;
    const choice = (name: string) => view.getByRole('radio', { name });
    const create = () => view.getByRole('button', { name: 'Create' }) as HTMLButtonElement;
    const drawing = () =>
      view.queryByRole('img', { name: 'The code as it will be saved' })?.querySelector('path') ??
      null;
    const type = (name: string, value: string) =>
      fireEvent.change(field(name), { target: { value } });
    return { view, field, choice, create, drawing, type, onClose };
  };

  it('opens empty, on text, as a 40 mm SVG at medium error correction, with nothing to create', () => {
    const { view, field, choice, create, drawing } = open();
    expect(view.getByRole('dialog', { name: 'New QR Code' })).toBeDefined();
    expect(field('Text or link').value).toBe('');
    expect(field('Text or link').hasAttribute('data-autofocus')).toBe(true);
    expect(field('Name').value).toBe('QR code.svg');
    expect(choice('Text or link').getAttribute('aria-checked')).toBe('true');
    expect(choice('SVG').getAttribute('aria-checked')).toBe('true');
    expect(choice('Medium').getAttribute('aria-checked')).toBe('true');
    expect(field('Width').value).toBe('40');
    expect(drawing()).toBeNull();
    expect(create().disabled).toBe(true);
    expect(view.getByText('The code is drawn here as you type.')).toBeDefined();
    expect(
      view.getByText('Medium still reads with up to 15% of the code damaged or covered.'),
    ).toBeDefined();
  });

  it('draws the code that will be saved as the text and the error correction change', () => {
    const { view, choice, create, drawing, type } = open();
    type('Text or link', 'https://example.com/field-notes');
    const medium = encodeQR('https://example.com/field-notes', { correction: 'medium' });
    expect(drawing()!.getAttribute('d')).toBe(codePath(medium));
    expect(view.getByText('29 × 29 modules, 31 of 42 bytes.')).toBeDefined();
    expect(create().disabled).toBe(false);
    fireEvent.click(choice('High'));
    const high = encodeQR('https://example.com/field-notes', { correction: 'high' });
    expect(drawing()!.getAttribute('d')).toBe(codePath(high));
    expect(view.getByText('33 × 33 modules, 31 of 34 bytes.')).toBeDefined();
    expect(
      view.getByText('High still reads with up to 30% of the code damaged or covered.'),
    ).toBeDefined();
    // digits pack more tightly, and are counted as digits
    type('Text or link', '8675309');
    expect(view.getByText('21 × 21 modules, 7 of 17 digits.')).toBeDefined();
  });

  it('says what does not fit and offers nothing to create', () => {
    const { view, create, drawing, type } = open();
    type('Text or link', 'a'.repeat(3000));
    expect(view.getByRole('alert').textContent).toBe(
      'This is 3,000 bytes. A QR code holds at most 2,331 at this error correction.',
    );
    expect(drawing()).toBeNull();
    expect(create().disabled).toBe(true);
  });

  it('keeps the name’s stem when the format changes, and asks for pixels for a PNG', () => {
    const { view, field, choice, type } = open();
    type('Name', 'Guest Wi-Fi.svg');
    fireEvent.click(choice('PNG'));
    expect(field('Name').value).toBe('Guest Wi-Fi.png');
    expect(field('Pixels a module').value).toBe('16');
    expect(view.queryByRole('textbox', { name: 'Width' })).toBeNull();
    fireEvent.click(choice('PDF'));
    expect(field('Name').value).toBe('Guest Wi-Fi.pdf');
    expect(field('Width').value).toBe('40');
  });

  it('asks the desktop for the file with what was typed and chosen, then closes', async () => {
    const { field, choice, create, type, onClose } = open();
    type('Text or link', 'Shelf B4, bin 12');
    type('Name', 'Shelf label');
    fireEvent.click(choice('Quartile'));
    fireEvent.change(field('Width'), { target: { value: '25' } });
    fireEvent.blur(field('Width'));
    fireEvent.click(create());
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(createCode).toHaveBeenCalledExactlyOnceWith({
      destination: '/Users/a/Projects',
      name: 'Shelf label.svg',
      text: 'Shelf B4, bin 12',
      correction: 'quartile',
      format: 'svg',
      width: 25,
      scale: 16,
    });
  });

  it('makes a Wi-Fi card from a name, a security and a password, and keeps the text typed before', () => {
    const { view, field, choice, create, drawing, type } = open();
    type('Text or link', 'kept');
    fireEvent.click(choice('Wi-Fi network'));
    // nothing to make until the card is whole, said without alarm
    expect(create().disabled).toBe(true);
    expect(view.getByText('Enter the network’s name.').className).not.toContain('error');
    type('Network name', 'Field office');
    expect(view.getByText('Enter the network’s password.')).toBeDefined();
    type('Password', 'short');
    expect(view.getByText('A WPA password has 8 to 63 characters.')).toBeDefined();
    expect(drawing()).toBeNull();
    type('Password', 'correct;horse');
    const expected = encodeQR('WIFI:T:WPA;S:Field office;P:correct\\;horse;;');
    expect(drawing()!.getAttribute('d')).toBe(codePath(expected));
    fireEvent.click(view.getByRole('checkbox', { name: 'Hidden network' }));
    expect(drawing()!.getAttribute('d')).toBe(
      codePath(encodeQR('WIFI:T:WPA;S:Field office;P:correct\\;horse;H:true;;')),
    );
    fireEvent.click(choice('No password'));
    expect(field('Password').disabled).toBe(true);
    expect(drawing()!.getAttribute('d')).toBe(
      codePath(encodeQR('WIFI:T:nopass;S:Field office;H:true;;')),
    );
    fireEvent.click(choice('Text or link'));
    expect(field('Text or link').value).toBe('kept');
    expect(drawing()!.getAttribute('d')).toBe(codePath(encodeQR('kept')));
  });

  it('keeps only the kind in use within reach of the keyboard', () => {
    const { view, choice } = open();
    const pane = (name: string) =>
      view.getByRole('textbox', { name, hidden: true }).closest('.code-dialog-pane')!;
    expect(pane('Text or link').hasAttribute('inert')).toBe(false);
    expect(pane('Network name').hasAttribute('inert')).toBe(true);
    fireEvent.click(choice('Wi-Fi network'));
    expect(pane('Text or link').hasAttribute('inert')).toBe(true);
    expect(pane('Network name').hasAttribute('inert')).toBe(false);
  });

  it('stays open with the desktop’s words when the code is not saved, and can be tried again', async () => {
    createCode.mockRejectedValueOnce(
      new Error(
        'The code was not saved: it did not read back as one QR code. Try a higher error correction or less content.',
      ),
    );
    const { view, create, type, onClose } = open();
    type('Text or link', 'Shelf B4');
    fireEvent.click(create());
    await waitFor(() =>
      expect(view.getByRole('alert').textContent).toBe(
        'The code was not saved: it did not read back as one QR code. Try a higher error correction or less content.',
      ),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(create().disabled).toBe(false);
    fireEvent.click(create());
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(createCode).toHaveBeenCalledTimes(2);
  });

  it('has nothing to create without a name, and shows nothing without a folder', () => {
    const { create, type } = open();
    type('Text or link', 'Shelf B4');
    type('Name', '   ');
    expect(create().disabled).toBe(true);
    cleanup();
    const none = render(
      <CodeDialog context={context({ directory: undefined })} onClose={vi.fn()} />,
    );
    expect(none.container.innerHTML).toBe('');
  });
});
