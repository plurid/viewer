// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { context } from './support/readers';
import { FrameInspector } from '../src/renderer/previews/images/FrameInspector';
import { PreviewFrameContext } from '../src/renderer/previews/controls';
import type { SelectionReader } from '../src/renderer/previews/selection';

const worker = vi.hoisted(() => ({
  info: vi.fn(async () => 3),
  read: vi.fn(async (_dataset: number, index: number) => ({
    blob: new Blob(['image']),
    width: 300,
    height: 300,
    time: index * 0.1,
    duration: 0.1,
  })),
  close: vi.fn(),
}));
vi.mock('../src/renderer/previews/images/frame-session', () => ({ openFrames: () => worker }));

it('inspects one frame at a time, saves its position and returns to the original animation', async () => {
  const view = context('Sketch.apng', '');
  const state = { get: () => undefined, set: vi.fn() };
  const ctx = { ...view, state };
  const selections = new Set<SelectionReader>();
  const frame = { selections, details: () => () => {} };
  const original = [URL.createObjectURL, URL.revokeObjectURL] as const;
  URL.createObjectURL = vi.fn(() => 'blob:frame');
  URL.revokeObjectURL = vi.fn();
  try {
    const { container } = render(
      <PreviewFrameContext value={frame}>
        <FrameInspector context={ctx}>
          <div>Original animation</div>
        </FrameInspector>
      </PreviewFrameContext>,
    );
    const inspect = await screen.findByRole('button', { name: 'Inspect Frames' });
    expect(worker.read).not.toHaveBeenCalled();
    fireEvent.click(inspect);
    expect(await screen.findByText(/Frame 1 of 3/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next frame' }));
    expect(await screen.findByText(/Frame 2 of 3/)).toBeTruthy();
    await waitFor(() => expect(container.querySelector('img')?.src).toBe('blob:frame'));
    expect(state.set).toHaveBeenCalledWith('image.frame', 2);
    const image = container.querySelector('img')!;
    Object.defineProperties(image, { naturalWidth: { value: 300 }, naturalHeight: { value: 300 } });
    fireEvent.load(image);
    expect([...selections][0]?.()).toMatchObject({
      anchor: { kind: 'image', part: { kind: 'frame', index: 2 } },
    });
    expect([...selections][0]?.()?.text).toContain('100 ms');
    fireEvent.click(screen.getByRole('button', { name: 'Show Animation' }));
    expect(screen.getByText('Original animation')).toBeTruthy();
    expect(state.set).toHaveBeenCalledWith('image.frame', 0);
  } finally {
    [URL.createObjectURL, URL.revokeObjectURL] = original;
  }
});
