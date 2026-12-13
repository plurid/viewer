// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { context } from './support/readers';
import RenderedImagePreview from '../src/renderer/previews/modules/RenderedImagePreview';
import { PreviewFrameContext } from '../src/renderer/previews/controls';
import { collectSelection, type SelectionReader } from '../src/renderer/previews/selection';
import type { ImageRenditionRequest } from '../src/domain/previews/images/rendered';

function setup(badPage = 0) {
  const view = context('Statement.tiff', '');
  const rendition = vi.fn(async (_id: string, request?: ImageRenditionRequest) => {
    const page = request?.mode === 'page' ? request.page : 1;
    if (page === badPage) throw new Error('The file is damaged or incomplete.');
    return {
      ...view.resource,
      derivation: { kind: 'image' as const, decoder: 'test', pages: 3 },
      url: 'https://example.invalid/page-' + page,
      id: 'resource-' + page,
    };
  });
  const state = { get: () => undefined, set: vi.fn() };
  const services = { ...view.services, rendition, release: vi.fn(), cancelDocument: vi.fn() };
  const selections = new Set<SelectionReader>();
  const frame = { selections, details: () => () => {} };
  const component = render(
    <PreviewFrameContext value={frame}>
      <RenderedImagePreview {...view} state={state} services={services} />
    </PreviewFrameContext>,
  );
  async function shown(page: number) {
    await waitFor(() =>
      expect(component.container.querySelector('img')?.src).toContain('/page-' + page),
    );
    const image = component.container.querySelector('img')!;
    Object.defineProperties(image, { naturalWidth: { value: 800 }, naturalHeight: { value: 800 } });
    fireEvent.load(image);
  }
  return { shown, rendition, services, selections, state, view };
}

it('steps through a scan, releases the previous page and identifies a selected area by page', async () => {
  const { shown, state, services, selections, view } = setup();
  await shown(1);
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await shown(2);
  expect(state.set).toHaveBeenCalledWith('image.page', 2);
  expect(services.release).toHaveBeenCalledWith('resource-1');
  const [evidence] = collectSelection(
    view.resource.entry,
    [...selections].map((read) => read()),
    {
      viewport: { x: 0, y: 0, width: 800, height: 800 },
      area: { x: 0.1, y: 0, width: 0.5, height: 1 },
    },
  );
  expect(evidence?.source?.anchor).toMatchObject({
    kind: 'image',
    part: { kind: 'page', index: 2 },
    x: 0.1,
  });
  expect(evidence?.text).toContain('Page 2');
  fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
  await shown(1);
});

it('keeps navigation available across unreadable pages', async () => {
  const { shown } = setup(2);
  await shown(1);
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  expect(await screen.findByText('The file is damaged or incomplete.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await shown(3);
  expect(screen.getByRole('button', { name: 'Next page' }).hasAttribute('disabled')).toBe(true);
});
