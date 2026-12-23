// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Resource } from '@/domain/contracts';
import { initialize } from '@/renderer/state/store';
import ImageDiff from '@/renderer/diff/ImageDiff';
import { useComparisonSession } from '@/renderer/diff/useComparisonSession';
afterEach(cleanup);
it('compares SVG source and explains missing raster dimensions', async () => {
  initialize({ home: '/fixture', platform: 'darwin', state: null, locations: [], openPaths: [] });
  const file = { id: 'svg', entry: { mime: 'image/svg+xml', size: 50 } } as Resource;
  Object.assign(window, {
    viewer: {
      resource: vi.fn(async () => file),
      read: vi.fn(async () => ({ text: '<svg/>' })),
      stat: vi.fn(async () => ({ identity: '1:1', modified: 1, size: 50, kind: 'file' })),
      onEvent: () => () => {},
      release: vi.fn(async () => {}),
      watch: vi.fn(async () => {}),
      unwatch: vi.fn(async () => {}),
    },
  });
  const { result } = renderHook(() =>
    useComparisonSession(
      'pane',
      { kind: 'empty', name: 'empty' },
      { kind: 'file', path: '/fixture/icon.svg' },
      0,
    ),
  );
  await waitFor(() =>
    expect(result.current.state).toMatchObject({
      status: 'ready',
      content: { image: false, text: '<svg/>' },
    }),
  );
  render(
    <ImageDiff
      left={null}
      right={{ ...file, entry: { ...file.entry, mime: 'image/tiff' } }}
      mode="side"
    />,
  );
  expect(screen.getByText(/dimensions unavailable/i)).toBeTruthy();
});

it('shows a changed picture under a new address, and lets the older one go', async () => {
  let modified = 1;
  let grants = 0;
  const release = vi.fn(async () => {});
  Object.assign(window, {
    viewer: {
      resource: vi.fn(async (path: string) => ({
        id: `${path}#${++grants}`,
        entry: { path, mime: 'image/png', size: 50 },
      })),
      stat: vi.fn(async () => ({ identity: '1:1', modified, size: 50, kind: 'file' })),
      onEvent: () => () => {},
      release,
      watch: vi.fn(async () => {}),
      unwatch: vi.fn(async () => {}),
    },
  });
  const { result } = renderHook(() =>
    useComparisonSession(
      'pane',
      { kind: 'empty', name: 'empty' },
      { kind: 'file', path: '/fixture/a.png' },
      0,
    ),
  );
  const shown = () =>
    result.current.state.status === 'ready' ? result.current.state.content.right?.id : undefined;
  await waitFor(() => expect(shown()).toBe('/fixture/a.png#1'));
  modified = 2;
  act(() => result.current.refresh());
  await waitFor(() => expect(shown()).toBe('/fixture/a.png#2'), { timeout: 3000 });
  await waitFor(() => expect(release).toHaveBeenCalledExactlyOnceWith('/fixture/a.png#1'));
});
