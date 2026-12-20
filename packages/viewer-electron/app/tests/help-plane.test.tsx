// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stateSchema } from '../src/desktop/persistence/storage';
import type { Bootstrap, HelpPane } from '../src/domain/contracts';
import { paneTitle } from '../src/domain/workspaces/planes';
import { CommandsContext } from '../src/renderer/commands/context';
import { CommandRegistry } from '../src/renderer/commands/registry';
import type { CommandContext } from '../src/renderer/commands/registry';
import { windowCommands } from '../src/renderer/commands/window';
import type { WindowActions } from '../src/renderer/commands/window';
import HelpPlane from '../src/renderer/help/HelpPlane';
import { addContentPane } from '../src/renderer/state/panes';
import {
  activeWorkspace,
  flushState,
  getState,
  initialize,
  updatePane,
  useViewer,
} from '../src/renderer/state/store';
import { contentPlaneActions } from '../src/renderer/workspace/content-planes';
import type { WorkspaceController } from '../src/renderer/workspace/context';
import { paneRoute } from '../src/renderer/workspace/tree';

// a small set of pages stands in for the documentation: what they say is not under test
const fixture = vi.hoisted(() => ({
  pages: {
    'guides/README.md': [
      '# Guides',
      '',
      '- [Get started](getting-started.md)',
      '- [Shortcuts](../reference/shortcuts.md)',
      '- [Roadmap](../research/roadmap.md#next)',
      '- [Website](https://plurid.com/viewer)',
      '- [Renamed](renamed.md)',
      '- [A file](file:///etc/passwd)',
    ].join('\n'),
    'guides/getting-started.md': [
      '# Your first five minutes',
      '',
      '![Columns view](../media/columns.png)',
      '',
      '![A film](../media/create.mp4)',
      '',
      '[Prefix keys](../reference/shortcuts.md#prefix-keys)',
      '',
      '[Further down](#later)',
      '',
      '## Later',
      '',
      'The end.',
    ].join('\n'),
    'reference/shortcuts.md': [
      '# Keyboard shortcuts',
      '',
      '## Prefix keys',
      '',
      '[All guides](../guides/README.md)',
    ].join('\n'),
  } as Record<string, string>,
}));
vi.mock('../src/renderer/help/pages', () => ({
  helpPageList: () => Object.keys(fixture.pages),
  helpText: (page: string) => fixture.pages[page],
  helpTitle: (page: string) => fixture.pages[page]?.split('\n')[0]!.slice(2),
  helpPictureAddress: (name: string) =>
    name === 'columns.png' ? './assets/columns-4f2a.png' : undefined,
}));

const home = '/Users/al';
const openAddress = vi.fn(async (_address: string) => {});
const start = (changes: Partial<Bootstrap> = {}) =>
  initialize({ home, platform: 'darwin', state: null, locations: [], openPaths: [], ...changes });

/** The plane as the workspace draws it: it follows its pane in the saved state. */
function Shown({ id }: { id: string }) {
  const pane = useViewer((state) => activeWorkspace(state).panes.find((item) => item.id === id));
  return pane?.type === 'help' ? <HelpPlane pane={pane} /> : null;
}
function open(page = 'guides/README.md') {
  const id = crypto.randomUUID();
  act(() => addContentPane({ id, type: 'help', path: home, page }));
  const registry = new CommandRegistry();
  render(
    <CommandsContext.Provider value={registry}>
      <Shown id={id} />
    </CommandsContext.Provider>,
  );
  return { id, registry };
}
const page = (id: string) =>
  (activeWorkspace().panes.find((pane) => pane.id === id) as HelpPane).page;
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const follow = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const scroller = () => document.querySelector<HTMLElement>('.help-page')!;
/** jsdom lays nothing out: a heading says where it would be. */
function place(anchor: string, top: number) {
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.dataset.anchor === anchor ? top : 0;
  });
}

beforeEach(() => {
  start();
  Object.assign(window, { viewer: { save: vi.fn(async () => {}), openAddress } });
  openAddress.mockClear();
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await flushState(false);
});

describe('a Help plane', () => {
  it('shows its page from this copy of Viewer, with the pictures that ship', () => {
    open('guides/getting-started.md');
    expect(screen.getByRole('region', { name: 'Help' })).toBeTruthy();
    expect(title()).toBe('Your first five minutes');
    const picture = screen.getByRole('img', { name: 'Columns view' }) as HTMLImageElement;
    expect(picture.getAttribute('src')).toBe('./assets/columns-4f2a.png');
    // what does not ship is named, never fetched
    expect(screen.queryByRole('img', { name: 'A film' })).toBeNull();
    expect(screen.getByText('[Image: A film]')).toBeTruthy();
    expect(openAddress).not.toHaveBeenCalled();
  });

  it('opens a linked page in place and goes back and forward through what was read', () => {
    const { id } = open();
    expect(button('Back').disabled).toBe(true);
    expect(button('Forward').disabled).toBe(true);
    expect(button('Contents').disabled).toBe(true);
    expect(button('Get started').title).toBe('Your first five minutes');
    follow('Get started');
    expect(page(id)).toBe('guides/getting-started.md');
    expect(title()).toBe('Your first five minutes');
    expect(button('Back').disabled).toBe(false);
    expect(button('Contents').disabled).toBe(false);
    follow('Prefix keys');
    expect(title()).toBe('Keyboard shortcuts');
    follow('Back');
    expect(title()).toBe('Your first five minutes');
    expect(button('Forward').disabled).toBe(false);
    follow('Back');
    expect(title()).toBe('Guides');
    expect(button('Back').disabled).toBe(true);
    follow('Forward');
    follow('Forward');
    expect(page(id)).toBe('reference/shortcuts.md');
    expect(button('Forward').disabled).toBe(true);
    // a link chosen after going back starts a new way forward
    follow('Back');
    follow('Further down');
    follow('Back');
    expect(title()).toBe('Guides');
    follow('Shortcuts');
    expect(button('Forward').disabled).toBe(true);
    follow('Back');
    expect(title()).toBe('Guides');
  });

  it('lands on the heading a link names, on another page or its own', () => {
    place('prefix-keys', 480);
    const { id } = open('guides/getting-started.md');
    scroller().scrollTop = 90;
    follow('Prefix keys');
    expect(page(id)).toBe('reference/shortcuts.md');
    expect(scroller().scrollTop).toBe(480);
    // a page opened with no heading starts at its top
    follow('All guides');
    expect(scroller().scrollTop).toBe(0);
    vi.restoreAllMocks();
    place('later', 300);
    follow('Get started');
    follow('Further down');
    expect(page(id)).toBe('guides/getting-started.md');
    expect(scroller().scrollTop).toBe(300);
    // staying on the page adds nothing to go back through
    follow('Back');
    expect(title()).toBe('Guides');
  });

  it('opens what it does not hold in the browser, at the installed release', () => {
    start({ release: { version: '0.1.0-2', build: 700 } });
    open();
    follow('Roadmap');
    follow('Renamed');
    follow('Website');
    expect(openAddress.mock.calls).toEqual([
      ['https://github.com/plurid/viewer/blob/v0.1.0-2/docs/research/roadmap.md#next'],
      ['https://github.com/plurid/viewer/blob/v0.1.0-2/docs/guides/renamed.md'],
      ['https://plurid.com/viewer'],
    ]);
    expect(button('Roadmap').title).toBe(
      'https://github.com/plurid/viewer/blob/v0.1.0-2/docs/research/roadmap.md#next',
    );
    expect(title()).toBe('Guides');
    expect(button('Back').disabled).toBe(true);
  });

  it('follows the default branch in a development run, and reports a refused address', async () => {
    open();
    follow('Roadmap');
    expect(openAddress).toHaveBeenCalledExactlyOnceWith(
      'https://github.com/plurid/viewer/blob/master/docs/research/roadmap.md#next',
    );
    openAddress.mockRejectedValueOnce(new Error('No browser is set.'));
    await act(async () => follow('Website'));
    expect(getState().notice).toBe('No browser is set.');
  });

  it('leaves a link in any other scheme as text', () => {
    open();
    expect(screen.queryByRole('button', { name: 'A file' })).toBeNull();
    expect(screen.getByText('A file').tagName).toBe('SPAN');
  });

  it('says so when its page is not in this version, and offers the contents', () => {
    const { id } = open('guides/removed-later.md');
    expect(screen.getByText('This page is not in this version of Viewer')).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Contents' }).at(-1)!);
    expect(page(id)).toBe('guides/README.md');
    expect(title()).toBe('Guides');
  });

  it('keeps a page chosen from the Help menu in what Back goes through', () => {
    const { id } = open();
    act(() => updatePane(id, { page: 'reference/shortcuts.md' }));
    expect(title()).toBe('Keyboard shortcuts');
    follow('Back');
    expect(title()).toBe('Guides');
    follow('Forward');
    expect(title()).toBe('Keyboard shortcuts');
  });

  it('answers Back, Forward and Help Contents by name, for its own plane only', async () => {
    const { id, registry } = open();
    const context = (paneID: string): CommandContext => ({
      scope: 'window',
      workspaceID: activeWorkspace().id,
      paneID,
      selection: [],
      clipboard: null,
      jobs: [],
    });
    const offered = (paneID: string = id) =>
      registry
        .list({ paneID, global: false })
        .map((command) => command.id)
        .sort();
    expect(offered()).toEqual([]);
    follow('Get started');
    expect(offered()).toEqual(['back', 'help-contents']);
    await act(async () => {
      await registry.invoke('back', { paneID: id });
    });
    expect(title()).toBe('Guides');
    expect(offered()).toEqual(['forward']);
    await act(async () => {
      await registry.invoke('forward', { paneID: id });
    });
    expect(title()).toBe('Your first five minutes');
    await act(async () => {
      await registry.invoke('help-contents', { paneID: id });
    });
    expect(title()).toBe('Guides');
    // a key's label asks about any plane: another plane's Back is not this one's
    expect(offered('another-plane')).toEqual([]);
    expect(registry.label('back', context('another-plane'))).toBe('Back');
    expect(registry.label('back', { ...context('another-plane'), scope: 'folder' })).toBe('Back');
  });
});

describe('opening Help', () => {
  function planes() {
    const controller = {
      focusPane: vi.fn<WorkspaceController['focusPane']>(),
      rootID: vi.fn<WorkspaceController['rootID']>(() => 'root'),
      openDiff: vi.fn<WorkspaceController['openDiff']>(),
      open: vi.fn<WorkspaceController['open']>(),
      existingPaneID: vi.fn<WorkspaceController['existingPaneID']>(),
    };
    const actions = contentPlaneActions({
      controller: () => controller,
      registerContent: (pane, parentID) => addContentPane(pane, !parentID),
    });
    return { controller, actions };
  }
  const help = () => activeWorkspace().panes.filter((pane) => pane.type === 'help') as HelpPane[];

  it('opens one plane a workspace, at the contents or the page named', () => {
    const { controller, actions } = planes();
    actions.openHelp();
    expect(help()).toEqual([
      { id: expect.any(String), type: 'help', path: home, page: 'guides/README.md' },
    ]);
    const id = help()[0]!.id;
    expect(controller.focusPane).toHaveBeenLastCalledWith(id, { activate: true });
    actions.openHelp('reference/shortcuts.md');
    expect(help()).toEqual([{ id, type: 'help', path: home, page: 'reference/shortcuts.md' }]);
    // Help alone brings the plane forward on the page it shows
    actions.openHelp();
    expect(help()).toEqual([{ id, type: 'help', path: home, page: 'reference/shortcuts.md' }]);
    expect(controller.focusPane).toHaveBeenCalledTimes(3);
    expect(activeWorkspace().roots).toContain(id);
  });

  it('opens at the page named when no Help plane is open', () => {
    const { actions } = planes();
    actions.openHelp('guides/getting-started.md');
    expect(help().map((pane) => pane.page)).toEqual(['guides/getting-started.md']);
  });

  it('is three commands in the window, which the Help menu chooses too', () => {
    const openHelp = vi.fn();
    const actions = {
      workspace: new Proxy({} as Record<string, unknown>, {
        get: (_target, name) => (name === 'openHelp' ? openHelp : vi.fn()),
      }),
      ready: true,
      tool: null,
    } as unknown as WindowActions;
    const context = {
      scope: 'window',
      workspaceID: '',
      selection: [],
    } as unknown as CommandContext;
    const commands = windowCommands(actions).filter((command) => command.id.startsWith('help'));
    expect(commands.map((command) => [command.id, command.label, command.group])).toEqual([
      ['help', 'Viewer Help', 'Help'],
      ['help-getting-started', 'Getting Started', 'Help'],
      ['help-keyboard-shortcuts', 'Keyboard Shortcuts', 'Help'],
    ]);
    for (const command of commands) {
      expect(command.when(context), command.id).toBe(true);
      expect(command.when({ ...context, scope: 'sidebar' }), command.id).toBe(false);
      void command.run(context);
    }
    expect(openHelp.mock.calls).toEqual([
      [],
      ['guides/getting-started.md'],
      ['reference/shortcuts.md'],
    ]);
    const waiting = windowCommands({ ...actions, ready: false }).find((item) => item.id === 'help');
    expect(waiting!.when(context)).toBe(false);
  });
});

describe('a Help plane in the saved workspace', () => {
  it('is saved with its page, and is named Help', () => {
    const { id } = open('reference/shortcuts.md');
    const saved = stateSchema.parse(getState().saved);
    const pane = saved.workspaces[0]!.panes.find((item) => item.id === id);
    expect(pane).toEqual({ id, type: 'help', path: home, page: 'reference/shortcuts.md' });
    expect(paneTitle(pane!)).toBe('Help');
    expect(paneRoute('help', id)).toBe(`/help/${id}`);
  });

  it('is refused with a page that is not a guide or reference page, or with anything more', () => {
    const { id } = open();
    const state = (changes: Record<string, unknown>) => {
      const saved = structuredClone(getState().saved);
      const space = saved.workspaces[0]!;
      space.panes = space.panes.map((pane) =>
        pane.id === id ? ({ ...pane, ...changes } as HelpPane) : pane,
      );
      return saved;
    };
    expect(stateSchema.safeParse(state({})).success).toBe(true);
    for (const page of ['research/roadmap.md', '../../etc/passwd', 'guides/a/b.md', '', 7])
      expect(stateSchema.safeParse(state({ page })).success, String(page)).toBe(false);
    expect(stateSchema.safeParse(state({ url: 'https://example.com' })).success).toBe(false);
    expect(stateSchema.safeParse(state({ path: 'relative' })).success).toBe(false);
  });
});
