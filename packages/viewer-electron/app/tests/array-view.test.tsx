// @vitest-environment jsdom
import { it, expect, vi, beforeAll, afterAll } from 'vitest';
import { fireEvent, screen, render } from '@testing-library/react';
import { sourceVersion } from '../src/domain/files/inspection';
import { context, show } from './support/readers';
import { PreviewFrameFixture } from './support/preview-frame';
import ArrayPreview from '../src/renderer/previews/modules/ArrayPreview';
import { summarize } from '../src/domain/previews/arrays/grid';

const closed = vi.fn();
vi.mock('../src/renderer/previews/arrays/session', () => ({
  openArrays: ({ entry }: { entry: { extension: string } }) => ({
    info: async () => [
      {
        label: 'Data',
        format: entry.extension === 'dcm' ? 'DICOM' : 'FITS',
        type: 'int16',
        shape: [2, 2, 2],
        width: 2,
        height: 2,
        frames: 2,
        medical: entry.extension === 'dcm',
      },
    ],
    read: async (_: number, slice: number) =>
      summarize(Float64Array.from([1, 2, 3, 4], (n) => n + 10 * slice)),
    close: closed,
  }),
}));
beforeAll(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    createImageData: () => ({ data: new Uint8ClampedArray(16) }),
    putImageData: () => {},
  } as unknown as CanvasRenderingContext2D);
});
afterAll(() => vi.restoreAllMocks());

it('selects a number by keyboard, retains it when stepping through slices and closes its reader', async () => {
  const view = show(ArrayPreview, 'Series.fits', '');
  const canvas = await screen.findByLabelText('Array values');
  expect(screen.getByLabelText('Selected value').textContent).toContain('1');
  fireEvent.keyDown(canvas, { key: 'ArrowRight' });
  expect(screen.getByLabelText('Selected value').textContent).toContain('2');
  fireEvent.click(screen.getByRole('button', { name: 'Next slice' }));
  expect((await screen.findByText('12')).closest('output')).toBeTruthy();
  view.unmount();
  expect(closed).toHaveBeenCalled();
});
it('returns to a referenced point and shows the privacy and orientation warning on scans', async () => {
  const c = context('Series.dcm', '');
  render(
    <PreviewFrameFixture>
      <ArrayPreview
        {...c}
        evidence={{
          anchor: { kind: 'array', dataset: 0, slice: 1, x: 0, y: 1 },
          quote: '',
          path: c.resource.entry.path,
          version: sourceVersion(c.resource.entry),
        }}
      />
    </PreviewFrameFixture>,
  );
  expect(await screen.findByText('13')).toBeTruthy();
  expect(screen.getByText(/diagnosis/i).textContent).toMatch(/identif/i);
});
