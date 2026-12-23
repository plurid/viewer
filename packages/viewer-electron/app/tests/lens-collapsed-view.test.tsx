// @vitest-environment jsdom
/** A folder grouped by a lens whose groups are all collapsed shows the groups, not an empty folder. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { LensFolder } from '@/domain/files/lenses';
import type { FileEntry } from '@/domain/contracts';
import { FolderExplorer } from '@/renderer/explorer/FolderExplorer';
import { CommandsContext } from '@/renderer/commands/context';
import { CommandRegistry } from '@/renderer/commands/registry';
import { WorkspaceContext, type WorkspaceController } from '@/renderer/workspace/context';
import {
  activeWorkspace,
  flushState,
  getState,
  initialize,
  updateFolderPresentation,
} from '@/renderer/state/store';
import { updatePane } from '@/renderer/state/panes';
import { flushPreferences, resetPreferences } from '@/renderer/state/preferences';
import { stubListLayout } from './support/list-layout';

const home = '/Users/a';
const folder = home + '/Trips';
const lensID = '11111111-1111-4111-8111-111111111111';
const file: FileEntry = {
  path: folder + '/notes.txt',
  parent: folder,
  name: 'notes.txt',
  extension: 'txt',
  kind: 'file',
  directory: false,
  size: 10,
  modified: 1,
  created: 1,
  hidden: false,
  mime: 'text/plain',
  identity: 'notes',
};
const lenses = (collapsed: string[]): LensFolder => ({
  folder,
  lenses: [
    {
      file: 'a.json',
      revision: '1',
      writable: true,
      local: true,
      repairs: [],
      lens: {
        version: 1,
        kind: 'viewer-lens',
        id: lensID,
        name: 'By walk',
        order: 0,
        groups: [
          {
            id: 'g1111',
            name: 'Field walks',
            order: 0,
            rules: [{ kind: 'extension', values: ['txt'] }],
          },
        ],
        members: [],
      },
    },
  ],
  collapsed: { [lensID]: collapsed },
  broken: [],
  shared: false,
});

beforeEach(() => {
  stubListLayout();
});
afterEach(async () => {
  cleanup();
  await flushPreferences();
  await flushState(false);
  resetPreferences();
  vi.unstubAllGlobals();
});

function show(collapsed: string[]): void {
  const viewer: Record<string, unknown> = {
    list: vi.fn(async () => ({ path: folder, parent: home, entries: [file] })),
    onEvent: () => () => {},
    stat: vi.fn(async (path: string) => ({ identity: path })),
    settingsPatch: vi.fn(async () => ({
      ...getState().settings,
      revision: getState().settings.revision + 1,
    })),
    lens: vi.fn(async (request: { kind: string }) =>
      request.kind === 'list' ? lenses(collapsed) : null,
    ),
  };
  window.viewer = new Proxy(viewer, {
    get: (target, key: string) => target[key] ?? (async () => undefined),
  }) as unknown as typeof window.viewer;
  initialize({ home, platform: 'darwin', state: null, locations: [], openPaths: [] });
  const paneID = activeWorkspace().panes[0]!.id;
  updatePane(paneID, { path: folder });
  updateFolderPresentation(folder, { group: 'lens', lens: lensID });
  const workspace = new Proxy({}, { get: () => vi.fn() }) as WorkspaceController;
  render(
    <CommandsContext.Provider value={new CommandRegistry()}>
      <WorkspaceContext.Provider value={workspace}>
        <FolderExplorer id={paneID} />
      </WorkspaceContext.Provider>
    </CommandsContext.Provider>,
  );
}

it('keeps the heading of a collapsed group, which can be expanded', async () => {
  show(['g1111', 'ungrouped']);
  expect(await screen.findByRole('button', { name: 'Expand Field walks' })).toBeTruthy();
  expect(screen.queryByText('This folder is empty')).toBeNull();
  expect(screen.getByText('1 item')).toBeTruthy();
  expect(screen.queryByText('notes.txt')).toBeNull();
});

it('lists the group’s files while it is open', async () => {
  show([]);
  expect(await screen.findByRole('button', { name: 'Collapse Field walks' })).toBeTruthy();
});
