// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { context } from './support/readers';
import RenderedImagePreview from '../src/renderer/previews/modules/RenderedImagePreview';
import { PreviewFrameContext } from '../src/renderer/previews/controls';
import type { SelectionReader } from '../src/renderer/previews/selection';

const worker = vi.hoisted(() => ({
  info: vi.fn(async () => [
    {
      name: 'Guides',
      visible: false,
      opacity: 255,
      width: 40,
      height: 50,
      raster: true,
      x: 0,
      y: 0,
      blend: 'norm',
    },
    {
      name: 'Light',
      visible: true,
      opacity: 128,
      width: 10,
      height: 10,
      raster: true,
      x: 1,
      y: 0,
      blend: 'norm',
    },
    {
      name: 'Exposure',
      visible: true,
      opacity: 255,
      width: 0,
      height: 0,
      raster: false,
      x: 0,
      y: 0,
      blend: 'norm',
    },
  ]),
  read: vi.fn(async () => ({ blob: new Blob(['image']), width: 40, height: 50 })),
  close: vi.fn(),
}));
vi.mock('../src/renderer/previews/images/layer-session', () => ({ openLayers: () => worker }));

function setup() {
  const view = context('Poster.psd', '');
  const rendition = vi.fn(async () => ({
    ...view.resource,
    url: 'https://example.invalid/saved',
    id: 'merged',
  }));
  const selections = new Set<SelectionReader>();
  const frame = { selections, details: () => () => {} };
  const services = { ...view.services, rendition, release: vi.fn(), cancelDocument: vi.fn() };
  const state = { get: () => undefined, set: vi.fn() };
  const component = render(
    <PreviewFrameContext value={frame}>
      <RenderedImagePreview {...view} state={state} services={services} />
    </PreviewFrameContext>,
  );
  return { ...component, rendition, selections, state };
}

it('opens the saved Photoshop picture first and reads just the chosen layer', async () => {
  const create = vi.fn(() => 'blob:layer');
  const revoke = vi.fn();
  const original = [URL.createObjectURL, URL.revokeObjectURL] as const;
  URL.createObjectURL = create;
  URL.revokeObjectURL = revoke;
  try {
    const { container, selections, unmount } = setup();
    const picker = await screen.findByRole('button', { name: 'Layer Saved composite' });
    expect(container.querySelector('img')?.src).toContain('/saved');
    expect(worker.read).not.toHaveBeenCalled();
    fireEvent.click(picker);
    expect(screen.getByRole('menuitemradio', { name: /Guides/ }).textContent).toContain('Hidden');
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Light/ }));
    await waitFor(() => expect(container.querySelector('img')?.src).toBe('blob:layer'));
    expect(worker.read).toHaveBeenCalledTimes(1);
    expect(worker.read).toHaveBeenCalledWith(0, 1, expect.any(AbortSignal));
    const image = container.querySelector('img')!;
    Object.defineProperties(image, { naturalWidth: { value: 40 }, naturalHeight: { value: 50 } });
    fireEvent.load(image);
    expect([...selections][0]?.()).toMatchObject({
      anchor: { kind: 'image', part: { kind: 'layer', index: 2 } },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Next layer' }));
    expect(await screen.findByText(/no saved pixels/)).toBeTruthy();
    expect(worker.read).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledWith('blob:layer');
    fireEvent.click(screen.getByRole('button', { name: 'Show Composite' }));
    await waitFor(() => expect(container.querySelector('img')?.src).toContain('/saved'));
    unmount();
    expect(worker.close).toHaveBeenCalled();
  } finally {
    [URL.createObjectURL, URL.revokeObjectURL] = original;
  }
});

it('keeps the composite visible if layer metadata is damaged', async () => {
  worker.info.mockRejectedValueOnce(new Error('opaque details from input'));
  const { container } = setup();
  expect(await screen.findByText(/couldn’t read these layers/i)).toBeTruthy();
  expect(container.querySelector('img')?.src).toContain('/saved');
  expect(container.textContent).not.toContain('opaque details');
});
