// @vitest-environment jsdom
/**
 * ⌘K OVER QUICK PREVIEW is for the file it shows: its preview's commands come first, "rotate" finds
 * them before a command that writes a copy, and running one leaves the preview open. Its title bar
 * holds the format's main tools alone; "…" lists the rest. A preview behind it is not asked, and
 * its own commands are listed nowhere else.
 */
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { FileEntry } from '../src/domain/contracts';
import type { LineHost } from '../src/renderer/command-line/host';
import type { WorkspaceController } from '../src/renderer/workspace/context';
import { CommandPalette } from '../src/renderer/commands/CommandPalette';
import { CommandsContext } from '../src/renderer/commands/context';
import { quickPreviewRequest } from '../src/renderer/commands/quick-preview';
import {
  CommandRegistry,
  quickPreviewSource,
  rankCommands,
} from '../src/renderer/commands/registry';
import type {
  CommandContext,
  CommandDefinition,
  ResolvedCommand,
} from '../src/renderer/commands/registry';
import { QuickPreview } from '../src/renderer/previews/QuickPreview';
import { WorkspaceContext } from '../src/renderer/workspace/context';
import {
  activeWorkspace,
  flushState,
  getState,
  initialize,
  quickPreview,
  useViewer,
} from '../src/renderer/state/store';
import { flushPreferences, resetPreferences } from '../src/renderer/state/preferences';
import { addPane } from '../src/renderer/state/panes';

HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.removeAttribute('open');
};

const picture: FileEntry = {
  path: '/fixture/drone.png',
  name: 'drone.png',
  parent: '/fixture',
  extension: 'png',
  mime: 'image/png',
  kind: 'file',
  directory: false,
  size: 739_900,
  created: 1,
  modified: 1,
  hidden: false,
  identity: 'drone',
};
const workspace = {
  openPath: vi.fn(async () => {}),
  focusPane: vi.fn(),
} as unknown as WorkspaceController;
const copied = vi.fn();
const optimized = vi.fn();
let registry: CommandRegistry;
let paneID = '';

/** The window's commands: one that writes a turned copy, one that opens a window of its own. */
const windowCommands = (): CommandDefinition[] => {
  const withFile = {
    group: 'Files',
    when: (context: CommandContext) => context.selection.length > 0,
  };
  return [
    {
      ...withFile,
      id: 'rotate-copy-right',
      label: 'Rotated Copy, Right',
      aliases: ['rotate right'],
      run: copied,
    },
    { ...withFile, id: 'optimize-files', label: 'Optimize…', run: optimized },
    { id: 'rotate-space', label: 'Rotate Space', group: 'Space', when: () => true, run: vi.fn() },
  ];
};
const planeContext = (): CommandContext => ({
  scope: 'window',
  workspaceID: activeWorkspace().id,
  paneID: getState().activePane,
  path: '/fixture',
  directory: '/fixture',
  selection: [],
  jobs: [],
  clipboard: null,
});

/** Quick Preview, and ⌘K once it is asked for. */
function Window() {
  const session = useViewer((state) => state.quickPreview);
  const [palette, setPalette] = useState(false);
  const host: LineHost = {
    registry,
    context: planeContext,
    workspace,
    invoke: vi.fn(async () => true),
    newWorkspace: vi.fn(),
    switchWorkspace: vi.fn(),
    palette: vi.fn(),
  };
  return (
    <>
      <button onClick={() => setPalette(true)}>⌘K</button>
      {session && <QuickPreview session={session} />}
      {palette && (
        <CommandPalette
          mode="commands"
          onMode={vi.fn()}
          onClose={() => setPalette(false)}
          line={{ host, run: vi.fn() }}
        />
      )}
    </>
  );
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  Object.assign(window, {
    viewer: {
      resource: vi.fn(async () => ({
        id: 'drone',
        url: 'viewer-resource://drone',
        entry: picture,
      })),
      stat: vi.fn(async () => picture),
      release: vi.fn(async () => {}),
      watch: vi.fn(async () => {}),
      unwatch: vi.fn(async () => {}),
      save: vi.fn(async () => {}),
      settingsPatch: vi.fn(async () => getState().settings),
      list: vi.fn(async () => ({ entries: [] })),
      onEvent: vi.fn(() => () => {}),
      applications: vi.fn(async () => ({ defaultName: 'Preview', applications: [] })),
      imageMetadata: vi.fn(async () => undefined),
    },
  });
  initialize({ home: '/fixture', platform: 'darwin', state: null, locations: [], openPaths: [] });
  paneID = addPane('/fixture', 'folder', true, { remember: false }).id;
  registry = new CommandRegistry();
  registry.register('window', { context: planeContext, definitions: windowCommands });
});
afterEach(async () => {
  cleanup();
  copied.mockClear();
  optimized.mockClear();
  await flushPreferences();
  await flushState(false);
  resetPreferences();
  vi.unstubAllGlobals();
});

async function open() {
  const view = render(
    <CommandsContext.Provider value={registry}>
      <WorkspaceContext.Provider value={workspace}>
        <Window />
      </WorkspaceContext.Provider>
    </CommandsContext.Provider>,
  );
  act(() =>
    quickPreview([picture.path], { paneID, workspaceID: getState().saved.activeWorkspace }),
  );
  await waitFor(() => expect(quickPreviewRequest(registry)).toBeTruthy());
  return view;
}
const turn = () => document.querySelector<HTMLElement>('.image-stage')?.dataset.turn;
const titleBar = () => document.querySelector<HTMLElement>('.quick-preview-dialog > header')!;
const buttons = (element: HTMLElement) =>
  [...element.querySelectorAll('button')].map(
    (button) => button.getAttribute('aria-label') ?? button.textContent,
  );
/** What ⌘K lists, top to bottom, for what was typed. */
async function palette(query = '') {
  fireEvent.click(screen.getByText('⌘K'));
  const input = await screen.findByRole('combobox', { name: 'Search commands' });
  if (query) fireEvent.change(input, { target: { value: query } });
  const rows = () => [...document.querySelectorAll<HTMLElement>('.command-result')];
  await waitFor(() => expect(rows().length).toBeGreaterThan(0));
  return { input, rows };
}
const starts = (row: HTMLElement | undefined, label: string) =>
  expect(row?.textContent.startsWith(label), row?.textContent).toBe(true);

describe('Quick Preview of a picture', () => {
  it('shows the two turns, "…" and Close, and no button that ⌘K or "…" has', async () => {
    await open();
    await waitFor(() =>
      expect(buttons(titleBar())).toEqual(['Rotate left', 'Rotate right', 'More actions', 'Close']),
    );
    const footer = document.querySelector<HTMLElement>('.quick-preview-dialog footer')!;
    expect(buttons(footer).join(' ')).not.toMatch(/Hex|Optimize/);
  });

  it('lists the picture’s own commands and the file’s tools in "…"', async () => {
    await open();
    fireEvent.click(within(titleBar()).getByRole('button', { name: 'More actions' }));
    const menu = await screen.findByRole('dialog', { name: 'Preview actions' });
    for (const label of ['Rotate Left', 'Fit Image', 'Zoom In', 'Optimize…'])
      expect(within(menu).getByText(label), label).toBeTruthy();
    fireEvent.click(within(menu).getByText('Rotate Left'));
    await waitFor(() => expect(turn()).toBe('270'));
    expect(getState().quickPreview).toBeTruthy();
  });
});

describe('⌘K over Quick Preview', () => {
  it('starts with what the preview can do, under its own heading', async () => {
    await open();
    const { rows } = await palette();
    starts(rows()[0], 'Rotate Left');
    starts(rows()[1], 'Rotate Right');
    expect(document.body.textContent).toContain('This preview');
    // the footer says what it is for
    expect(document.querySelector('.palette-path')?.textContent).toContain('drone');
  });

  it('turns the picture and leaves it open', async () => {
    await open();
    const { input, rows } = await palette('rotate right');
    starts(rows()[0], 'Rotate Right');
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(turn()).toBe('90'));
    expect(getState().quickPreview).toBeTruthy();
    expect(copied).not.toHaveBeenCalled();
  });

  it('closes the preview first for a command that opens a window, and gives it the file', async () => {
    await open();
    const { input, rows } = await palette('optimize');
    starts(rows()[0], 'Optimize…');
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(optimized).toHaveBeenCalledOnce());
    expect(getState().quickPreview).toBeFalsy();
    expect(optimized.mock.calls[0]![0]).toMatchObject({ selection: [picture] });
  });
});

describe('whose commands are listed', () => {
  const source = (sourceID: string, id: string, label: string) =>
    registry.register(sourceID, {
      context: () => ({ ...planeContext(), paneID, subject: picture }),
      definitions: () => [{ id, label, group: 'Preview', when: () => true, run: vi.fn() }],
    });
  const labels = (quick: boolean) =>
    registry
      .list({ paneID, scope: 'window', context: planeContext(), quick })
      .filter((item) => item.group === 'Preview')
      .map((item) => item.label);

  it('Quick Preview’s while it is asked, else the plane’s own', () => {
    source(quickPreviewSource, 'preview.a', 'Over the window');
    source(`shown:${paneID}`, 'preview.b', 'In the folder’s plane');
    expect(labels(true)).toEqual(['Over the window']);
    expect(labels(false)).toEqual(['In the folder’s plane']);
  });
});

describe('what a query finds', () => {
  const command = (id: string, label: string, aliases: string[] = [], group = 'Files') =>
    ({ id, label, aliases, group, primary: false }) as unknown as ResolvedCommand;
  const turnLeft = command('preview.image-rotate-left', 'Rotate Left', ['picture'], 'Preview');
  const copyLeft = command('rotate-copy-left', 'Rotated Copy, Left', ['rotate left']);
  const all = [copyLeft, command('rotate-space', 'Rotate Space'), turnLeft];
  const found = (query: string, recent: string[] = []) =>
    rankCommands(all, query, recent).map((item) => item.id);

  it('puts the preview’s command first, however recent another was', () => {
    expect(found('rotate', ['rotate-copy-left', 'rotate-space'])[0]).toBe(turnLeft.id);
    expect(found('rotate left', ['rotate-copy-left'])[0]).toBe(turnLeft.id);
  });

  it('takes several words in any order, from the label, the aliases or the group', () => {
    expect(found('left rotate')[0]).toBe(turnLeft.id);
    expect(found('picture rotate')).toEqual([turnLeft.id]);
    expect(found('rotate nothing')).toEqual([]);
  });
});
