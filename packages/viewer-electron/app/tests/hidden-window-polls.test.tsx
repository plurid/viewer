// @vitest-environment jsdom
/** The Trash and Volumes read nothing while the window is hidden, and catch up when it is shown. */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { initialize } from '@/renderer/state/store';
import { WorkspaceContext } from '@/renderer/workspace/context';
import type { WorkspaceController } from '@/renderer/workspace/context';
import { Volumes } from '@/renderer/ui/navigation/Volumes';
import { Trash } from '@/renderer/ui/trash/Trash';
import { mockElementBox } from './support/layout';
import { showWindow } from './support/window-visibility';

const trashList = vi.fn(async () => ({
  items: [],
  ancestors: [],
  locations: [],
  revision: 'one',
  truncated: false,
  canEmpty: false,
}));
const volumesList = vi.fn(async () => []);

beforeEach(() => {
  vi.useFakeTimers();
  mockElementBox(800, 360);
  Object.assign(window, {
    viewerNative: true,
    viewer: { save: vi.fn(), trashList, volumesList },
  });
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  initialize({ home: '/fixtures', platform: 'darwin', locations: [], state: null, openPaths: [] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  showWindow(true);
});

const cases: [string, ReactNode, { mock: { calls: unknown[] } }][] = [
  ['the Trash', <Trash key="trash" onClose={() => {}} />, trashList],
  ['Volumes', <Volumes key="volumes" onClose={() => {}} open={async () => true} />, volumesList],
];
it.each(cases)('%s waits while the window is hidden', async (_name, dialog, read) => {
  const wait = (time: number) => act(async () => void (await vi.advanceTimersByTimeAsync(time)));
  const start = read.mock.calls.length;
  const reads = () => read.mock.calls.length - start;
  const view = render(
    <WorkspaceContext.Provider value={{} as WorkspaceController}>
      {dialog}
    </WorkspaceContext.Provider>,
  );
  await wait(0);
  expect(reads()).toBe(1);
  await wait(5000);
  expect(reads()).toBe(2);
  act(() => showWindow(false));
  await wait(60_000);
  expect(reads()).toBe(2);
  await act(async () => showWindow(true));
  expect(reads()).toBe(3);
  await wait(5000);
  expect(reads()).toBe(4);
  view.unmount();
  await wait(20_000);
  expect(reads()).toBe(4);
});
