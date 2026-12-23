import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileEntry, OperationJob } from '@/domain/contracts';
import { browseSession, clearSessions, updateBrowseSession } from '@/renderer/workspace/sessions';
import {
  CommandRegistry,
  rankCommands,
  type CommandContext,
  type CommandDefinition,
  type ResolvedCommand,
} from '@/renderer/commands/registry';
import { folderCommands, type FolderActions } from '@/renderer/commands/folder';
import { contextMenuSections, type MenuSection } from '@/renderer/commands/menu';
import { textEditFor } from '@/renderer/commands/editing';
import { copyPathCommand } from '@/renderer/commands/copy-path';
import { programCommands } from '@/renderer/commands/programs';
import { paletteRows } from '@/renderer/commands/palette-sections';
import { catalogCommands } from '@/renderer/commands/window-commands/catalog';
import { historyCommands } from '@/renderer/commands/window-commands/history';
import { setJobs } from '@/renderer/state/jobs';
import { windowScopes } from '@/renderer/commands/window-commands/scope';
import type { Pane } from '@/domain/contracts';
import { windowCommands } from '@/renderer/commands/window';
import type { WindowActions } from '@/renderer/commands/window-commands/scope';
import { planOrigin } from '@/renderer/actions/commands';
import type { WorkspaceController } from '@/renderer/workspace/context';
import {
  activeWorkspace,
  flushState,
  getState,
  initialize,
  navigate,
  refreshClipboard,
  receiveSettings,
  receiveJob,
  rememberCommand,
} from '@/renderer/state/store';

const file = (name: string, directory = false): FileEntry => ({
  path: `/fixtures/${name}`,
  parent: '/fixtures',
  name,
  directory,
  kind: directory ? 'directory' : 'file',
  extension: 'txt',
  size: 10,
  created: 0,
  modified: 0,
  hidden: false,
  mime: 'text/plain',
  identity: name,
});
const actions: FolderActions = {
  open: vi.fn(),
  dialog: vi.fn(),
  trash: vi.fn(),
  info: vi.fn(),
  openWith: vi.fn(),
  destination: vi.fn(),
  search: vi.fn(),
  path: vi.fn(),
  refresh: vi.fn(),
  selectAll: vi.fn(),
  invertSelection: vi.fn(),
};
const operate = vi.fn();
const save = vi.fn();
const pictureJob = (status: OperationJob['status']): OperationJob => ({
  id: 'pending-picture',
  revision: status === 'queued' ? 1 : 2,
  kind: 'mkfile',
  status,
  sources: [],
  destination: '/fixtures',
  bytesDone: 0,
  bytesTotal: 0,
  itemsDone: status === 'completed' ? 1 : 0,
  itemsTotal: 1,
  completed:
    status === 'completed' ? [{ source: '', destination: '/fixtures/Pasted image.png' }] : [],
  errors: [],
  errorCount: 0,
  undoable: status === 'completed',
});
let context: CommandContext;
let registry: CommandRegistry;
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  clearSessions();
  vi.stubGlobal('window', {
    dispatchEvent: vi.fn(),
    viewer: {
      save,
      operate,
      copyPaths: vi.fn(async () => {}),
      clipboardRead: vi.fn(async () => null),
      clipboardPaste: vi.fn(async () => null),
      list: vi.fn(async () => ({ entries: [] })),
      stat: vi.fn(async () => Promise.reject(new Error('No such folder.'))),
    },
  });
  initialize({ home: '/fixtures', platform: 'darwin', state: null, locations: [], openPaths: [] });
  const pane = activeWorkspace().panes[0];
  context = {
    scope: 'files',
    workspaceID: activeWorkspace().id,
    paneID: pane.id,
    folder: pane.type === 'folder' ? pane : undefined,
    directory: pane.path,
    path: pane.path,
    selection: [file('one.txt')],
    clipboard: null,
    jobs: [],
  };
  registry = new CommandRegistry((id, chosen) => rememberCommand(id, chosen.selection));
  registry.register(`folder:${pane.id}`, {
    context: () => context,
    definitions: () => folderCommands(actions),
    valid: (invocation, live) => invocation.path === live.path,
  });
});
afterEach(async () => {
  await flushState(false);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('contextual commands', () => {
  it('keeps Undo and Redo on the most recent action after Clear Finished and a snapshot', async () => {
    const undo = vi.fn();
    const redo = vi.fn();
    Object.assign(window.viewer, { undo, redo });
    registry.register('window', {
      context: () => ({ ...context, scope: 'window' }),
      definitions: () => historyCommands(windowScopes({ ready: true } as WindowActions)),
    });
    const first = { ...pictureJob('completed'), id: 'one' };
    const last = { ...pictureJob('completed'), id: 'two' };
    receiveJob(first);
    receiveJob(last);
    for (const job of [last, first]) receiveJob({ ...job, dismissed: true, revision: 3 });
    await registry.invoke('undo-file', {});
    expect(undo).toHaveBeenLastCalledWith('two');
    const undone = (job: OperationJob) => ({
      ...job,
      revision: 4,
      undoable: false,
      redoable: true,
      dismissed: true,
    });
    receiveJob(undone(last));
    receiveJob(undone(first));
    setJobs([undone(first), undone(last)]);
    await registry.invoke('redo-file', {});
    expect(redo).toHaveBeenLastCalledWith('one');
    // A long-running operation can finish after a later save in another window.
    setJobs([
      { ...first, revision: 5, historyOrder: 20 },
      { ...last, revision: 5, historyOrder: 19 },
    ]);
    await registry.invoke('undo-file', {});
    expect(undo).toHaveBeenLastCalledWith('one');
  });
  it('keeps a command an agent ran out of Recent commands (2026-10-20)', async () => {
    // An agent's commands ran through the person's path and were ranked first in the palette.
    const chosen = vi.fn();
    const own = new CommandRegistry(chosen);
    const run = vi.fn();
    own.register('window', {
      context: () => context,
      definitions: () => [{ id: 'probe', label: 'Probe', group: 'Test', when: () => true, run }],
    });
    expect(await own.invoke('probe', { remember: false })).toBe(true);
    expect(run).toHaveBeenCalledOnce();
    expect(chosen).not.toHaveBeenCalled();
    await own.invoke('probe', {});
    // with its context, so the selection's kind learns what was chosen for it
    expect(chosen).toHaveBeenCalledWith(
      'probe',
      expect.objectContaining({ directory: '/fixtures' }),
    );
  });
  it('offers native actions through captured selection and hides them on other platforms', async () => {
    const definitions = folderCommands(actions);
    for (const id of ['tags', 'make-alias', 'native-quick-look', 'share']) {
      expect(definitions.find((command) => command.id === id)!.when(context)).toBe(true);
      expect(
        definitions.find((command) => command.id === id)!.when({ ...context, selection: [] }),
      ).toBe(false);
    }
    await registry.invoke('tags', { paneID: context.paneID });
    expect(actions.info).toHaveBeenCalledWith(
      expect.objectContaining({ selection: context.selection }),
    );
    initialize({ home: '/fixtures', platform: 'linux', state: null, locations: [], openPaths: [] });
    for (const id of ['tags', 'make-alias', 'native-quick-look', 'share'])
      expect(definitions.find((command) => command.id === id)!.when(context)).toBe(false);
  });
  it('offers converting image copies only to another format', () => {
    const definitions = folderCommands(actions);
    const image = (name: string): FileEntry => ({
      ...file(name),
      extension: name.slice(name.lastIndexOf('.') + 1),
    });
    const offered = (...names: string[]) =>
      ['convert-png', 'convert-jpeg', 'rotate-copy-left'].filter((id) =>
        definitions
          .find((command) => command.id === id)!
          .when({ ...context, selection: names.map(image) }),
      );
    expect(offered('Shot.png')).toEqual(['convert-jpeg', 'rotate-copy-left']);
    expect(offered('Photo.JPG', 'Scan.jpeg')).toEqual(['convert-png', 'rotate-copy-left']);
    // A mixed selection converts each other image; one already in the format gets a copy.
    expect(offered('Shot.png', 'Photo.jpg')).toEqual([
      'convert-png',
      'convert-jpeg',
      'rotate-copy-left',
    ]);
    expect(offered('Photo.heic')).toEqual(['convert-png', 'convert-jpeg', 'rotate-copy-left']);
    // A GIF or TIFF gets one too: an animated or multipage one is refused, saying why, as made.
    expect(offered('Loop.gif')).toEqual(['convert-png', 'convert-jpeg', 'rotate-copy-left']);
    expect(offered('Scan.tiff')).toEqual(['convert-png', 'convert-jpeg', 'rotate-copy-left']);
  });
  const commandsIn = (sections: MenuSection[]): string[] =>
    sections.flatMap((section) =>
      section.entries.flatMap((entry) =>
        entry.kind === 'command' ? [entry.command.id] : commandsIn(entry.sections),
      ),
    );
  it('keeps recent shortcuts in their normal groups with independent row IDs', () => {
    const commands = registry.list({ paneID: context.paneID });
    const pinned = { ...commands[0], id: 'custom.fixture', group: 'Actions', primary: true };
    commands.push(pinned);
    const sections = contextMenuSections(commands, ['missing', 'rename', 'copy', 'info']);
    expect(sections[0].label).toBe('Recent');
    expect(commandsIn([sections[0]])).toEqual(['rename', 'copy']);
    expect(sections[1].label).toBe('Pinned');
    expect(commandsIn([sections[1]])).toEqual(['custom.fixture']);
    // every command has its row, but for the tag colors: the menu shows those as one row of dots
    expect(commandsIn(sections.slice(1)).sort()).toEqual(
      commands
        .filter((command) => !command.swatch)
        .map((command) => command.id)
        .sort(),
    );
    expect(commands.filter((command) => command.swatch)).toHaveLength(7);
    const rowIDs = (sections: MenuSection[]): string[] =>
      sections.flatMap((section) =>
        section.entries.flatMap((entry) => [
          entry.id,
          ...(entry.kind === 'submenu' ? rowIDs(entry.sections) : []),
        ]),
      );
    expect(new Set(rowIDs(sections)).size).toBe(rowIDs(sections).length);
    expect(commandsIn(sections).filter((id) => id === 'rename')).toHaveLength(2);
    const view = sections
      .flatMap((section) => section.entries)
      .find((entry) => entry.id === 'menu.View');
    expect(view?.kind).toBe('submenu');
    if (view?.kind === 'submenu') {
      expect(
        view.sections.flatMap((section) => section.entries).map((entry) => entry.id),
      ).toContain('menu.Columns');
      expect(
        view.sections.flatMap((section) => section.entries).map((entry) => entry.id),
      ).toContain('menu.Group by');
    }
    expect(rankCommands(commands, 'date created', [])[0].id).toBe('column.created');
  });
  it('keeps a scoped view picker immediate and background menus free of selected-file actions', () => {
    const scoped = registry.list({
      paneID: context.paneID,
      ids: ['view-list', 'view-grid', 'view-columns', 'view-gallery'],
    });
    const sections = contextMenuSections(scoped, [], true);
    expect(
      sections.flatMap((section) => section.entries).every((entry) => entry.kind === 'command'),
    ).toBe(true);
    expect(commandsIn(sections)).toEqual(scoped.map((command) => command.id));
    const columnPicker = registry.list({
      paneID: context.paneID,
      ids: ['column.modified', 'column.created', 'column.kind', 'column.size', 'wrap-file-names'],
    });
    expect(
      contextMenuSections(columnPicker, [], true)
        .flatMap((section) => section.entries)
        .every((entry) => entry.kind === 'command'),
    ).toBe(true);
    const background = registry.list({
      paneID: context.paneID,
      scope: 'folder',
      context: { selection: [] },
    });
    const ids = commandsIn(contextMenuSections(background, ['rename', 'copy']));
    expect(ids).not.toContain('rename');
    expect(ids).not.toContain('copy');
    expect(ids).toContain('new-folder');
  });
  it('finds a collection plane by its pane, as folder and preview planes are found', () => {
    const collection = { ...context, paneID: 'collection-pane' };
    const before = registry.scopedSnapshot('collection-pane');
    registry.register('collection:collection-pane', {
      context: () => collection,
      definitions: () => folderCommands(actions),
      valid: () => true,
    });
    expect(registry.context('collection-pane')).toBe(collection);
    expect(registry.scopedSnapshot('collection-pane')).toBeGreaterThan(before);
  });
  it('routes project and usage questions to read-only views before any work starts', () => {
    const tools = { showWork: vi.fn(), showAgentSessions: vi.fn() };
    registry.register('window', {
      context: () => context,
      definitions: () =>
        programCommands(
          {} as WorkspaceController,
          async () => false,
          undefined,
          undefined,
          undefined,
          tools,
        ).filter((d) => d.id === 'agent-runs' || d.id === 'where-are-we'),
    });
    const commands = registry.list({ paneID: context.paneID });
    for (const [phrase, id] of [
      ['Where are we with everything?', 'where-are-we'],
      ['what needs my attention', 'where-are-we'],
      ['agent usage', 'agent-runs'],
      ['finish this batch and stop', 'agent-runs'],
    ] as const) {
      expect(paletteRows(commands, phrase, []).rows[0]?.id, phrase).toBe(id);
    }
    expect(tools.showWork).not.toHaveBeenCalled();
  });

  it('searches short aliases and label prefixes before loose matches', () => {
    const rows = registry.list({ paneID: context.paneID });
    expect(rankCommands(rows, 'rn', [])[0].id).toBe('rename');
    expect(rankCommands(rows, 'cp', [])[0].id).toBe('copy');
    expect(rankCommands(rows, 'nf', [])[0].id).toBe('new-folder');
    expect(rankCommands(rows, 're', [])[0].id).toBe('rename');
    expect(rankCommands(rows, 'zz', [])).toEqual([]);
  });
  it('finds New Files Plane by its earlier name, and New Folder… first by "folder"', () => {
    const controller: Record<string, unknown> = {
      parentPaneID: () => undefined,
      isDocked: () => false,
      arrangementHistory: () => ({ canUndo: false, canRedo: false }),
      hasRepeatedPreviews: () => false,
      planePinState: () => ({ pinnable: false, pinned: false, collapsed: false }),
      selectedPaneIDs: () => [],
      planeStacks: () => [],
    };
    const windowActions = {
      workspace: new Proxy(controller, { get: (target, key: string) => target[key] ?? vi.fn() }),
      ready: true,
      tool: null,
    } as unknown as WindowActions;
    registry.register('window', {
      context: () => context,
      definitions: () => windowCommands(windowActions),
    });
    const rows = registry.list({ paneID: context.paneID });
    const ranked = (query: string) => paletteRows(rows, query, []).rows.map((row) => row.id);
    for (const query of ['folder plane', 'new folder plane', 'files plane', 'new files plane'])
      expect(ranked(query)[0], query).toBe('new-root-folder');
    // the plane's earlier name does not take "folder" from the commands that make one
    for (const query of ['folder', 'new folder']) {
      const order = ranked(query);
      expect(order.indexOf('new-folder'), query).toBeGreaterThanOrEqual(0);
      expect(order.indexOf('new-folder'), query).toBeLessThan(order.indexOf('new-root-folder'));
    }
  });
  it('drops commands that only scatter the letters of a word another command contains', () => {
    const row = (id: string, label: string, aliases: string[] = []) =>
      ({ id, label, aliases, group: 'Files' }) as unknown as ResolvedCommand;
    const rows = [
      row('convert', 'Convert images…'),
      row('invert', 'Invert selection'),
      row('chat', 'Chat about files', ['conversation']),
    ];
    expect(rankCommands(rows, 'convert', []).map((item) => item.id)).toEqual(['convert']);
    // with no command containing the word, approximate matches still help
    expect(rankCommands(rows, 'convrt', []).map((item) => item.id)).toContain('convert');
    // and several words still match across a label
    expect(
      rankCommands([row('copy-path', 'Copy full path')], 'copy path', []).map((item) => item.id),
    ).toEqual(['copy-path']);
  });
  it('places the last two applicable actions first without duplicates', () => {
    const rows = registry.list({ paneID: context.paneID });
    const ranked = rankCommands(rows, '', ['missing', 'rename', 'copy', 'info']);
    expect(ranked.slice(0, 2).map((item) => item.id)).toEqual(['rename', 'copy']);
    expect(ranked.filter((item) => item.id === 'rename')).toHaveLength(1);
    expect(rankCommands(rows, 'new', ['rename', 'copy'])[0].id).toBe('new-folder');
  });
  it('copies selected paths as text and falls back to the clicked folder without a selection', async () => {
    const paths = [file('first.txt'), file('folder with spaces', true)];
    const selected = registry
      .list({ paneID: context.paneID, context: { selection: paths } })
      .find((command) => command.id === 'copy-path')!;
    context = { ...context, selection: [file('other.txt')] };
    await registry.run(selected);
    expect(window.viewer.copyPaths).toHaveBeenLastCalledWith(paths.map((file) => file.path));
    const background = registry
      .list({ paneID: context.paneID, scope: 'folder', context: { selection: [] } })
      .find((command) => command.id === 'copy-path')!;
    await registry.run(background);
    expect(window.viewer.copyPaths).toHaveBeenLastCalledWith([context.directory]);
    expect(operate).not.toHaveBeenCalled();
  });
  it('names open plane rows by their plane titles', () => {
    const scopes = windowScopes({ ready: true } as WindowActions);
    const fixtures = [
      [{ type: 'search', name: 'ext:pdf' }, 'ext:pdf'],
      [{ type: 'tools' }, 'Tool library'],
      [{ type: 'terminal' }, 'Terminal · project'],
      [{ type: 'git-changes' }, 'Git changes · project'],
      [{ type: 'canvas', title: 'Sketch' }, 'Sketch'],
      [{ type: 'chat' }, 'Chat'],
      [{ type: 'check', title: 'Report' }, 'Check Report'],
      [{ type: 'browser', url: 'https://example.com' }, 'example.com'],
    ] as const;
    const panes = fixtures.map(
      ([pane], index) => ({ ...pane, id: String(index), path: '/fixtures/project' }) as Pane,
    );
    const commands = catalogCommands({ ...scopes, space: { ...scopes.space, panes } });
    expect(commands.filter((c) => c.id.startsWith('plane:')).map((c) => c.label)).toEqual(
      fixtures.map(([, label]) => label),
    );
  });
  it('targets the preview subject from window commands', async () => {
    const subject = file('report.pdf');
    const preview: CommandContext = {
      ...context,
      scope: 'window',
      folder: undefined,
      directory: undefined,
      subject,
      path: subject.path,
      selection: [],
    };
    const newChat = vi.fn();
    const commands = windowCommands({
      workspace: new Proxy(
        { newChat },
        { get: (target, key: string) => (key === 'newChat' ? target.newChat : vi.fn()) },
      ),
      ready: true,
    } as unknown as WindowActions);
    for (const id of ['copy-path', 'inspect-file', 'new-chat']) {
      const command = commands.find((item) => item.id === id)!;
      expect(command.when(preview), id).toBe(true);
      if (id !== 'inspect-file') await command.run(preview);
    }
    expect(window.viewer.copyPaths).toHaveBeenCalledWith([subject.path]);
    expect(newChat).toHaveBeenCalledWith([subject.path]);
  });
  it('copies preview and sidebar paths without treating an unrelated file selection as their target', async () => {
    await copyPathCommand.run({ ...context, scope: 'preview', path: '/fixtures/model.step' });
    expect(window.viewer.copyPaths).toHaveBeenLastCalledWith(['/fixtures/model.step']);
    await copyPathCommand.run({
      ...context,
      scope: 'sidebar',
      sidebar: { section: 'favorites', path: '/fixtures/project' },
    });
    expect(window.viewer.copyPaths).toHaveBeenLastCalledWith(['/fixtures/project']);
    expect(copyPathCommand.when({ ...context, scope: 'workspace' })).toBe(false);
  });
  it('binds a menu action to its clicked target, while the next invocation uses the next target', async () => {
    const first = registry
      .list({ paneID: context.paneID, context: { selection: [file('one.txt')] } })
      .find((item) => item.id === 'rename')!;
    context = { ...context, selection: [file('two.txt')] };
    await registry.run(first);
    expect(actions.dialog).toHaveBeenLastCalledWith(
      'rename',
      expect.objectContaining({ selection: [file('one.txt')] }),
    );
    await registry.invoke('rename', { paneID: context.paneID });
    expect(actions.dialog).toHaveBeenLastCalledWith(
      'rename',
      expect.objectContaining({ selection: [file('two.txt')] }),
    );
    expect(getState().saved.ui.recentCommands).toEqual(['rename']);
    expect(JSON.stringify(getState().saved.ui.recentCommands)).not.toContain('/fixtures');
  });
  it('omits unavailable and background file actions; Quick Preview takes files and folders', () => {
    for (const selection of [[file('folder', true)], [file('one.txt')]]) {
      context = { ...context, selection };
      expect(
        registry.list({ paneID: context.paneID }).some((item) => item.id === 'quick-preview'),
      ).toBe(true);
    }
    const background = registry.list({
      paneID: context.paneID,
      scope: 'folder',
      context: { selection: [] },
    });
    expect(
      background.some((item) => ['rename', 'trash', 'copy', 'quick-preview'].includes(item.id)),
    ).toBe(false);
    expect(background.some((item) => item.id === 'new-folder')).toBe(true);
    context = { ...context, selection: [file('one.txt'), file('two.txt')] };
    expect(registry.list({ paneID: context.paneID }).some((item) => item.id === 'rename')).toBe(
      false,
    );
  });
  it('rechecks availability and refuses stale folder or unregistered preview commands', async () => {
    const first = registry.list({ paneID: context.paneID }).find((item) => item.id === 'rename')!;
    context = { ...context, path: '/other' };
    expect(await registry.run(first)).toBe(false);
    expect(actions.dialog).not.toHaveBeenCalled();
    const run = vi.fn();
    let available = true;
    const definitions: CommandDefinition[] = [
      { id: 'preview.fit', label: 'Fit', group: 'Preview', when: () => available, run },
    ];
    const remove = registry.register('preview:test', {
      context: () => ({ ...context, paneID: 'test' }),
      definitions: () => definitions,
    });
    const fit = registry.list({ paneID: 'test' })[0];
    available = false;
    expect(await registry.run(fit)).toBe(false);
    available = true;
    remove();
    expect(await registry.run(fit)).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });
  it('opens a Trash confirmation without invoking a destructive adapter', async () => {
    await registry.invoke('trash', { paneID: context.paneID });
    expect(actions.trash).toHaveBeenCalledWith(
      expect.objectContaining({ selection: [file('one.txt')] }),
    );
    expect(operate).not.toHaveBeenCalled();
  });
  it('does not paste an outdated file clipboard', async () => {
    context = { ...context, clipboard: { paths: ['/fixtures/source'], cut: true } };
    await registry.invoke('paste', { paneID: context.paneID });
    expect(operate).not.toHaveBeenCalled();
    await refreshClipboard();
    expect(getState().clipboard).toBeNull();
  });
  it('offers Paste here for a picture and keeps Move copied items here for files', async () => {
    context = { ...context, clipboard: { paths: [], cut: false, image: true } };
    const paste = folderCommands(actions).find((command) => command.id === 'paste')!;
    const move = folderCommands(actions).find((command) => command.id === 'paste-move')!;
    expect(paste.when(context)).toBe(true);
    expect(move.when(context)).toBe(false);
    for (const directory of ['/Volumes/External', '/fixtures/granted'])
      expect(paste.when({ ...context, directory })).toBe(true);
    expect(paste.when({ ...context, clipboard: null })).toBe(false);
    await registry.invoke('paste', { paneID: context.paneID });
    expect(window.viewer.clipboardPaste).toHaveBeenCalledExactlyOnceWith(context.directory);
    expect(window.viewer.clipboardRead).not.toHaveBeenCalled();
  });
  it('does not offer folder Paste in a preview context without a folder', () => {
    const paste = folderCommands(actions).find((command) => command.id === 'paste')!;
    expect(
      paste.when({
        ...context,
        scope: 'preview',
        folder: undefined,
        clipboard: { paths: [], cut: false, image: true },
      }),
    ).toBe(false);
  });
  it('does not move a picture when a previously copied file leaves the clipboard', async () => {
    context = { ...context, clipboard: { paths: ['/fixtures/source'], cut: false } };
    vi.mocked(window.viewer.clipboardRead).mockResolvedValueOnce({
      paths: [],
      cut: false,
      image: true,
    });
    await registry.invoke('paste-move', { paneID: context.paneID });
    expect(operate).not.toHaveBeenCalled();
    expect(window.viewer.clipboardPaste).not.toHaveBeenCalled();
  });
  it('finishes the paste command while its picture is still queued', async () => {
    context = { ...context, clipboard: { paths: [], cut: false, image: true } };
    receiveJob(pictureJob('queued'));
    vi.mocked(window.viewer.clipboardPaste).mockResolvedValueOnce({
      id: 'pending-picture',
      image: true,
    });
    let finished = false;
    const command = registry.invoke('paste', { paneID: context.paneID }).then(() => {
      finished = true;
    });
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(finished).toBe(true);
      expect(getState().jobs[0]?.status).toBe('queued');
    } finally {
      receiveJob(pictureJob('cancelled'));
      await command;
    }
  });
  it.each(['queued', 'listing'] as const)(
    'keeps a selection changed while the picture was %s',
    async (phase) => {
      const pane = context.folder!;
      const session = browseSession(pane.id, pane.path);
      session.selection = ['/fixtures/one.txt'];
      session.cursor = '/fixtures/one.txt';
      context = { ...context, clipboard: { paths: [], cut: false, image: true } };
      receiveJob(pictureJob('queued'));
      vi.mocked(window.viewer.clipboardPaste).mockResolvedValueOnce({
        id: 'pending-picture',
        image: true,
      });
      let listed: (listing: Awaited<ReturnType<typeof window.viewer.list>>) => void = () => {};
      vi.mocked(window.viewer.list).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            listed = resolve;
          }),
      );
      const command = registry.invoke('paste', { paneID: pane.id });
      await vi.advanceTimersByTimeAsync(0);
      if (phase === 'listing') {
        receiveJob(pictureJob('completed'));
        await vi.advanceTimersByTimeAsync(0);
      }
      session.selection = ['/fixtures/other.txt'];
      session.cursor = '/fixtures/other.txt';
      session.anchor = '/fixtures/other.txt';
      if (phase === 'queued') receiveJob(pictureJob('completed'));
      await vi.advanceTimersByTimeAsync(0);
      listed({ path: '/fixtures', parent: '/', entries: [file('Pasted image.png')] });
      await command;
      await vi.advanceTimersByTimeAsync(0);
      expect(session.selection).toEqual(['/fixtures/other.txt']);
      expect(session.cursor).toBe('/fixtures/other.txt');
      expect(session.anchor).toBe('/fixtures/other.txt');
    },
  );
  it('selects the copies Duplicate made', async () => {
    const pane = context.folder!;
    const session = browseSession(pane.id, pane.path);
    const copies = ['one copy.txt', 'two copy.txt'].map((name) => file(name));
    context = { ...context, selection: [file('one.txt'), file('two.txt')] };
    operate.mockResolvedValueOnce('duplicate-job');
    receiveJob({
      ...pictureJob('completed'),
      id: 'duplicate-job',
      kind: 'duplicate',
      completed: copies.map((copy) => ({ source: '', destination: copy.path })),
    });
    vi.mocked(window.viewer.list).mockResolvedValueOnce({
      path: '/fixtures',
      parent: '/',
      entries: [file('one.txt'), file('two.txt'), ...copies],
    });
    await registry.invoke('duplicate', { paneID: pane.id });
    await vi.advanceTimersByTimeAsync(0);
    expect(session.selection).toEqual(copies.map((copy) => copy.path));
    expect(session.cursor).toBe(copies[0]!.path);
  });
  it('selects the folder it came from in the parent folder, unless one is chosen there', async () => {
    const pane = context.folder!;
    const stat = vi.fn(async () => ({ ...file('fixtures'), path: '/fixtures', parent: '/' }));
    Object.assign(window.viewer, { stat });
    await registry.invoke('parent', { paneID: pane.id });
    await vi.advanceTimersByTimeAsync(0);
    expect(activeWorkspace().panes[0]!.path).toBe('/');
    expect(browseSession(pane.id, '/').selection).toEqual(['/fixtures']);
    updateBrowseSession(pane.id, '/', { selection: ['/other'] });
    navigate(pane.id, '/fixtures');
    context = { ...context, path: '/fixtures', directory: '/fixtures' };
    await registry.invoke('parent', { paneID: pane.id });
    await vi.advanceTimersByTimeAsync(0);
    expect(browseSession(pane.id, '/').selection).toEqual(['/other']);
  });
  it.each([false, true])(
    'selects the completed picture in its captured folder, columns=%s',
    async (columns) => {
      const pane = context.folder!;
      if (columns) pane.mode = 'columns';
      const session = browseSession(pane.id, pane.path);
      const directory = columns ? '/fixtures/child' : pane.path;
      session.columnDirectory = directory;
      const created = {
        ...file('Pasted image 2.png'),
        path: directory + '/Pasted image 2.png',
        parent: directory,
      };
      context = { ...context, directory, clipboard: { paths: [], cut: false, image: true } };
      receiveJob({
        id: 'picture-job',
        revision: 1,
        kind: 'mkfile',
        status: 'completed',
        sources: [],
        destination: directory,
        bytesDone: 10,
        bytesTotal: 10,
        itemsDone: 1,
        itemsTotal: 1,
        completed: [{ source: '', destination: created.path }],
        errors: [],
        errorCount: 0,
        undoable: true,
      });
      vi.mocked(window.viewer.clipboardPaste).mockResolvedValueOnce({
        id: 'picture-job',
        image: true,
      });
      vi.mocked(window.viewer.list).mockResolvedValueOnce({
        path: directory,
        parent: '/fixtures',
        entries: [created],
      });
      await registry.invoke('paste', { paneID: pane.id });
      await vi.advanceTimersByTimeAsync(0);
      expect(session.selection).toEqual([created.path]);
      expect(session.cursor).toBe(created.path);
      expect(session.cache.get(created.path)).toEqual(created);
      if (columns) expect(session.columnScope).toBe(directory);
    },
  );
  it('delegates native edit actions to text only while editing', () => {
    expect(textEditFor('copy', true)).toBe('copy');
    expect(textEditFor('undo-file', true)).toBe('undo');
    expect(textEditFor('select-all', true)).toBe('selectAll');
    expect(textEditFor('rename', true)).toBeUndefined();
    expect(textEditFor('copy', false)).toBeUndefined();
  });
  it('clears inaccessible clipboard items during background discovery without blocking navigation', async () => {
    vi.mocked(window.viewer.clipboardRead).mockResolvedValueOnce({
      paths: ['/fixtures/source'],
      cut: true,
    });
    await refreshClipboard();
    expect(getState().clipboard?.cut).toBe(true);
    vi.mocked(window.viewer.clipboardRead).mockRejectedValueOnce(new Error('Allow folder access.'));
    await expect(refreshClipboard(true)).resolves.toBeUndefined();
    expect(getState().clipboard).toBeNull();
    await registry.invoke('go-to', { paneID: context.paneID });
    expect(actions.dialog).toHaveBeenCalledWith(
      'go-to',
      expect.objectContaining({ directory: '/fixtures' }),
    );
  });
  it('reports a denied Paste and clears an earlier cut clipboard', async () => {
    vi.mocked(window.viewer.clipboardRead).mockResolvedValueOnce({
      paths: ['/fixtures/source'],
      cut: true,
    });
    await refreshClipboard();
    context = { ...context, clipboard: getState().clipboard };
    vi.mocked(window.viewer.clipboardPaste).mockRejectedValueOnce(
      new Error('Allow folder access.'),
    );
    await expect(registry.invoke('paste', { paneID: context.paneID })).rejects.toThrow(
      'Allow folder access.',
    );
    expect(getState().clipboard).toBeNull();
    expect(operate).not.toHaveBeenCalled();
  });
});

describe('custom actions that name a missing item (2026-10-20)', () => {
  it('says the recipe is missing instead of opening an empty Run action dialog', async () => {
    const settings = getState().settings;
    receiveSettings({
      ...settings,
      revision: settings.revision + 1,
      settings: {
        ...settings.settings,
        customActions: [
          {
            id: 'run-missing',
            name: 'Run missing',
            aliases: [],
            icon: 'command',
            shortcut: '',
            order: 0,
            pinned: false,
            when: { target: 'any', extensions: [], min: 0, max: 10000 },
            executor: { kind: 'recipe', recipeID: 'missing' },
          },
        ],
      },
    });
    const workspace = {} as WorkspaceController;
    const action = programCommands(workspace, async () => {}).find(
      (command) => command.id === 'custom.run-missing',
    )!;
    await expect(action.run(context)).rejects.toThrow('no longer exists');
    expect(window.dispatchEvent).not.toHaveBeenCalled();
  });
  it('says a built-in command it names is not available, instead of doing nothing', async () => {
    const settings = getState().settings;
    receiveSettings({
      ...settings,
      revision: settings.revision + 1,
      settings: {
        ...settings.settings,
        customActions: [
          {
            id: 'run-unknown',
            name: 'Run unknown',
            aliases: [],
            icon: 'command',
            shortcut: '',
            order: 0,
            pinned: false,
            when: { target: 'any', extensions: [], min: 0, max: 10000 },
            executor: { kind: 'builtin', command: 'no-such-command' },
          },
        ],
      },
    });
    const action = programCommands({} as WorkspaceController, async () => false).find(
      (command) => command.id === 'custom.run-unknown',
    )!;
    await expect(action.run(context)).rejects.toThrow('not a command available here');
  });
});

describe('where an action plan came from (2026-10-20)', () => {
  it('names a watch rule’s run as its own, not the person’s selection', () => {
    expect(planOrigin({ actor: 'user', workspaceID: 'watch-rule' })).toBe('Watch rule');
    expect(planOrigin({ actor: 'agent', workspaceID: 'workspace' })).toBe('From an agent');
    expect(planOrigin({ actor: 'user', workspaceID: 'workspace' })).toBe('Your selection');
  });
});
