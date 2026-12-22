// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ApplicationChoices } from '@/domain/files/metadata';
import { getState, initialize } from '@/renderer/state/store';
import { OpenWithDialog } from '@/renderer/ui/navigation/OpenWithDialog';

HTMLDialogElement.prototype.showModal ??= function () {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close ??= function () {
  this.removeAttribute('open');
};
const reader = { id: 'reader', name: 'Reader', default: false };
const preview = { id: 'preview', name: 'Preview', default: true };
const applications = vi.fn<() => Promise<ApplicationChoices>>();
const openWith = vi.fn(async () => {});
const alwaysOpenWith = vi.fn(async (_paths: string[], _id: string) => preview);
const close = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  applications.mockResolvedValue({
    supported: true,
    applications: [preview, reader],
    kind: 'PDF document',
  });
  Object.assign(window, {
    viewer: {
      applications,
      openWith,
      alwaysOpenWith,
      applicationIcon: async () => '',
      save: async () => {},
      onEvent: () => () => {},
    },
  });
  initialize({ home: '/fixtures', platform: 'darwin', state: null, locations: [], openPaths: [] });
});
afterEach(cleanup);

const dialog = async (paths = ['/fixtures/Plan.pdf']) => {
  render(<OpenWithDialog paths={paths} onClose={close} />);
  fireEvent.click(await screen.findByRole('option', { name: 'Reader' }));
};

it('opens once and changes no default until asked to', async () => {
  await dialog();
  fireEvent.click(screen.getByRole('button', { name: 'Open' }));
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(openWith).toHaveBeenCalledWith(['/fixtures/Plan.pdf'], 'reader');
  expect(alwaysOpenWith).not.toHaveBeenCalled();
  expect(getState().saved.recentFiles).toEqual(['/fixtures/Plan.pdf']);
});

it('makes the app the default for the kind it names, and Undo puts the earlier one back', async () => {
  await dialog();
  fireEvent.click(screen.getByRole('checkbox', { name: /Always open every PDF document/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Open' }));
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(alwaysOpenWith).toHaveBeenCalledWith(['/fixtures/Plan.pdf'], 'reader');
  expect(getState().notice).toBe('Reader now opens every PDF document.');
  await getState().undoNotice?.();
  expect(alwaysOpenWith).toHaveBeenLastCalledWith(['/fixtures/Plan.pdf'], 'preview');
});

it('says why macOS refused, and opens nothing', async () => {
  alwaysOpenWith.mockRejectedValueOnce(new Error('macOS kept the app it had.'));
  await dialog();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Open' }));
  expect((await screen.findByRole('alert')).textContent).toContain('macOS kept');
  expect(openWith).not.toHaveBeenCalled();
});

it('offers no such choice for files of different kinds', async () => {
  applications.mockResolvedValue({ supported: true, applications: [reader] });
  await dialog(['/fixtures/Plan.pdf', '/fixtures/Notes.txt']);
  expect(screen.queryByRole('checkbox')).toBeNull();
});
