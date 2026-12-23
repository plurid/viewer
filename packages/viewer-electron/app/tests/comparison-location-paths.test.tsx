// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DesktopEvent, FileEntry } from '@/domain/contracts';
import type { ComparisonRequest, ComparisonResult } from '@/domain/comparison/folders';
import { SourceCondition } from '@/domain/comparison/sources';
import { ComparisonControls } from '@/renderer/ui/comparison/Comparison';
import { PathHome } from '@/renderer/ui/PathLabel';
import { sendWindowEvent } from '@/renderer/app/window-events';
import { WorkspaceContext } from '@/renderer/workspace/context';
import type { WorkspaceController } from '@/renderer/workspace/context';

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.open = false;
  };
});
afterEach(cleanup);
it('shows an editable home-relative comparison path and sends the absolute location', async () => {
  const compare = vi.fn(async () => null);
  Object.assign(window, { viewer: { compare, onEvent: () => () => {} } });
  render(
    <WorkspaceContext.Provider value={{} as WorkspaceController}>
      <PathHome.Provider value="/sample/home">
        <ComparisonControls />
      </PathHome.Provider>
    </WorkspaceContext.Provider>,
  );
  act(() => sendWindowEvent('viewer:compare', ['/sample/home/Review samples', '/backup']));
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Left location' });
  expect(input.value).toBe('~/Review samples');
  fireEvent.change(input, { target: { value: '~/Work' } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Compare' })));
  expect(compare).toHaveBeenCalledWith(
    expect.objectContaining({ left: '/sample/home/Work', right: '/backup' }),
  );
});

const file = (name: string, modified = 1): FileEntry =>
  ({
    path: `/left/${name}`,
    name,
    kind: 'file',
    identity: '1:1',
    size: 5,
    modified,
    created: 1,
  }) as FileEntry;
const compared = (...files: FileEntry[]): ComparisonResult => ({
  id: 'run',
  left: '/left',
  right: '/right',
  rows: files.map((left) => ({ path: left.name, left, status: 'left-only' })),
  coverage: 'complete',
  hashes: false,
  errors: [],
  created: 1,
});
const tick = (name: string) =>
  screen.getByRole<HTMLInputElement>('checkbox', { name: `Copy ${name} from left to right` });
const press = (name: string) =>
  act(async () => fireEvent.click(screen.getAllByRole('button', { name }).at(-1)!));

it('says when the compared files changed, and keeps the ticks in a refresh', async () => {
  const results = [
    compared(file('a.txt'), file('b.txt'), file('c.txt')),
    compared(file('a.txt', 2), file('b.txt'), file('c.txt'), file('new.txt')),
  ];
  const requests: ComparisonRequest[] = [];
  const compare = vi.fn(async (request: ComparisonRequest) => {
    requests.push(request);
    return request.kind === 'run' ? results.shift()! : null;
  });
  let tell: (event: DesktopEvent) => void = () => {};
  const onEvent = (listener: typeof tell) => {
    tell = listener;
    return () => {};
  };
  Object.assign(window, { viewer: { compare, onEvent } });
  render(
    <WorkspaceContext.Provider value={{} as WorkspaceController}>
      <ComparisonControls />
    </WorkspaceContext.Provider>,
  );
  act(() => sendWindowEvent('viewer:compare', ['/left', '/right']));
  await press('Compare');
  expect(requests.map((request) => request.kind)).toEqual(['watch', 'run']);
  expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
  fireEvent.click(tick('b.txt'));

  const report = {
    id: requests[0]!.id,
    sides: { left: SourceCondition.Changed, right: SourceCondition.Current },
  };
  act(() => tell({ type: 'comparison-sources', report: { ...report, id: 'another' } }));
  expect(screen.queryByText(/changed after this comparison/)).toBeNull();
  act(() => tell({ type: 'comparison-sources', report }));
  expect(screen.getByText(/changed after this comparison/)).toBeTruthy();
  await press('Refresh');

  expect(['a.txt', 'b.txt', 'c.txt', 'new.txt'].map((name) => tick(name).checked)).toEqual([
    true,
    false,
    true,
    false,
  ]);
  expect(
    screen.getByText('1 item changed after you ticked them. Check them before you copy.'),
  ).toBeTruthy();
  expect(screen.getAllByText(/Changed since you looked/)).toHaveLength(2);
  expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();

  // looking at a row settles it
  fireEvent.click(tick('new.txt'));
  expect(screen.getAllByText(/Changed since you looked/)).toHaveLength(1);

  // its disk was ejected: the line names the side that is no longer followed
  const sides = { left: SourceCondition.Current, right: SourceCondition.Unfollowed };
  const { id } = requests.findLast((request) => request.kind === 'watch')!;
  act(() => tell({ type: 'comparison-sources', report: { id, sides } }));
  expect(screen.getByText(/no longer follows changes in right/)).toBeTruthy();
  const current = { left: SourceCondition.Current, right: SourceCondition.Current };
  act(() => tell({ type: 'comparison-sources', report: { id, sides: current } }));

  await press('Close');
  act(() => sendWindowEvent('viewer:compare', []));
  expect(screen.getByText(/doesn’t know what changed since/)).toBeTruthy();
});
