// @vitest-environment jsdom
/**
 * Finder tags where a person sees and changes them: dots on an item in List, Grid and Columns,
 * and a row of seven colors in a file's menu, each one a command the palette also lists.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { FileEntry } from '../src/domain/contracts';
import type { FileInformation, FileTag } from '../src/domain/files/information';
import { colorTagID, colorTags } from '../src/domain/files/information';
import type * as WorkspaceModule from '../src/renderer/workspace/context';
import { folderCommands } from '../src/renderer/commands/folder';
import type { FolderActions } from '../src/renderer/commands/folder';
import { contextMenuSections } from '../src/renderer/commands/menu';
import type { MenuSection } from '../src/renderer/commands/menu';
import { paletteRows } from '../src/renderer/commands/palette-sections';
import { CommandRegistry } from '../src/renderer/commands/registry';
import type { CommandContext } from '../src/renderer/commands/registry';
import type { ColumnNavigation } from '../src/renderer/explorer/column-navigation';
import { TagDots } from '../src/renderer/explorer/TagDots';
import { ColumnsView, GridView, ListView } from '../src/renderer/explorer/views';
import type { FileViewProps } from '../src/renderer/explorer/views';
import { activeWorkspace, initialize } from '../src/renderer/state/store';
import { ContextMenuResults } from '../src/renderer/ui/ContextMenuResults';

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({
    count,
    estimateSize,
  }: {
    count: number;
    estimateSize(index: number): number;
  }) => ({
    measure: () => {},
    scrollToIndex: () => {},
    getTotalSize: () => count * estimateSize(0),
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        key: index,
        start: index * estimateSize(index),
        size: estimateSize(index),
      })),
  }),
}));
vi.mock('../src/renderer/workspace/context', async (original) => ({
  ...(await original<typeof WorkspaceModule>()),
  useWorkspace: () => ({ rootID: () => undefined }),
}));

const red: FileTag = { name: 'Red', color: 6 };
const blue: FileTag = { name: 'Blue', color: 4 };
const plain: FileTag = { name: 'Field work', color: 0 };
const file = (name: string, tags?: FileTag[]): FileEntry => ({
  path: `/fixtures/${name}`,
  parent: '/fixtures',
  name,
  directory: false,
  kind: 'file',
  extension: 'txt',
  size: 10,
  created: 0,
  modified: 0,
  hidden: false,
  mime: 'text/plain',
  identity: name,
  ...(tags ? { tags } : {}),
});
/** What Finder holds for each path, as the desktop service reads and saves it. */
let stored: Map<string, { tags: FileTag[]; revision: number; canEdit: boolean }>;
const fileInformation = vi.fn(async (path: string) => {
  const held = stored.get(path);
  if (!held) throw new Error('No such file.');
  return {
    path,
    tags: held.tags,
    revision: String(held.revision),
    canEdit: held.canEdit,
  } as FileInformation;
});
const fileInformationUpdate = vi.fn(
  async (path: string, revision: string, patch: { tags?: FileTag[] }) => {
    const held = stored.get(path)!;
    if (String(held.revision) !== revision) throw new Error('Reload file information.');
    held.tags = patch.tags ?? held.tags;
    held.revision++;
    return { path, tags: held.tags, revision: String(held.revision) } as FileInformation;
  },
);
const hold = (entry: FileEntry, canEdit = true) =>
  stored.set(entry.path, { tags: entry.tags ?? [], revision: 1, canEdit });

let context: CommandContext;
let registry: CommandRegistry;
beforeEach(() => {
  vi.clearAllMocks();
  stored = new Map();
  Object.assign(window, {
    viewer: {
      fileInformation,
      fileInformationUpdate,
      save: vi.fn(async () => {}),
      folderSizeGet: vi.fn(async () => undefined),
    },
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  initialize({ home: '/fixtures', platform: 'darwin', state: null, locations: [], openPaths: [] });
  const pane = activeWorkspace().panes[0]!;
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
  registry = new CommandRegistry();
  registry.register(`folder:${pane.id}`, {
    context: () => context,
    definitions: () => folderCommands(new Proxy({}, { get: () => vi.fn() }) as FolderActions),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const select = (...entries: FileEntry[]) => {
  context = { ...context, selection: entries };
  for (const entry of entries) hold(entry);
};
const listed = () => registry.list({ paneID: context.paneID, context });
const command = (id: string) => listed().find((item) => item.id === id);
const run = (id: string) => registry.invoke(id, { paneID: context.paneID, context });
const tagsOf = (entry: FileEntry) => stored.get(entry.path)!.tags;

describe('an item’s tag dots', () => {
  it('are one dot a tag in its color, with a ring for a tag without one, and say their names', () => {
    const { container } = render(<TagDots tags={[red, plain]} />);
    const dots = container.querySelector('.file-tags')!;
    expect(dots.getAttribute('role')).toBe('img');
    expect(dots.getAttribute('aria-label')).toBe('Tags: Red, Field work');
    expect(dots.getAttribute('title')).toBe('Tags: Red, Field work');
    expect([...dots.children].map((dot) => dot.className)).toEqual([
      'tag-dot tag-color-6',
      'tag-dot tag-color-0',
    ]);
  });

  it('stop at three, and still name every tag', () => {
    const { container } = render(
      <TagDots tags={[red, blue, plain, { name: 'Later', color: 5 }]} />,
    );
    expect(container.querySelectorAll('.tag-dot')).toHaveLength(3);
    expect(container.querySelector('.file-tags')!.getAttribute('aria-label')).toBe(
      'Tags: Red, Blue, Field work, Later',
    );
  });

  it('are absent for an item without tags', () => {
    expect(render(<TagDots />).container.innerHTML).toBe('');
    expect(render(<TagDots tags={[]} />).container.innerHTML).toBe('');
  });

  it('show on the tagged item, and only there, in List, Grid and Columns', () => {
    const tagged = file('tagged.txt', [red, blue]);
    const props: FileViewProps = {
      entries: [file('plain.txt'), tagged],
      selection: [],
      selectionSet: new Set(),
      showHidden: false,
      select: vi.fn(),
      open: vi.fn(),
      context: vi.fn(),
      drag: vi.fn(),
    };
    const navigation = {
      trail: ['/fixtures'],
      scope: () => props.entries,
      directory: () => '/fixtures',
      activeDirectory: () => '/fixtures',
      activate: vi.fn(),
    } as unknown as ColumnNavigation;
    for (const content of [
      <ListView {...props} key="list" />,
      <GridView {...props} key="grid" />,
      <ColumnsView {...props} path="/fixtures" navigation={navigation} key="columns" />,
    ]) {
      const view = render(content);
      const dots = view.container.querySelectorAll('.file-tags');
      expect(dots).toHaveLength(1);
      expect(dots[0]!.closest('[data-file-path]')?.getAttribute('data-file-path')).toBe(
        tagged.path,
      );
      expect(dots[0]!.getAttribute('aria-label')).toBe('Tags: Red, Blue');
      view.unmount();
    }
  });
});

describe('a color in a file’s menu', () => {
  it('is a command for each of Finder’s seven colors, for a selection on a Mac', () => {
    select(file('one.txt'));
    expect(colorTags.map((tag) => command(colorTagID(tag))?.label)).toEqual([
      'Add Red Tag',
      'Add Orange Tag',
      'Add Yellow Tag',
      'Add Green Tag',
      'Add Blue Tag',
      'Add Purple Tag',
      'Add Gray Tag',
    ]);
    expect(command('tag-red')?.swatch).toEqual({ color: 6, on: false });
    context = { ...context, selection: [] };
    expect(command('tag-red')).toBeUndefined();
    initialize({ home: '/fixtures', platform: 'linux', state: null, locations: [], openPaths: [] });
    select(file('one.txt'));
    expect(command('tag-red')).toBeUndefined();
  });

  it('adds its tag to every selected item that lacks it, after the tags each already has', async () => {
    const one = file('one.txt');
    const two = file('two.txt', [blue]);
    const three = file('three.txt', [red, plain]);
    select(one, two, three);
    stored.get(two.path)!.revision = 4;
    expect(command('tag-red')).toMatchObject({ label: 'Add Red Tag', swatch: { on: false } });
    expect(await run('tag-red')).toBe(true);
    expect(tagsOf(one)).toEqual([red]);
    expect(tagsOf(two)).toEqual([blue, red]);
    // already tagged: left as it is, and not saved again
    expect(tagsOf(three)).toEqual([red, plain]);
    expect(fileInformationUpdate).toHaveBeenCalledTimes(2);
    expect(fileInformationUpdate).toHaveBeenCalledWith(one.path, '1', { tags: [red] });
    // each item is saved against the revision read for it
    expect(fileInformationUpdate).toHaveBeenCalledWith(two.path, '4', { tags: [blue, red] });
  });

  it('removes its tag when every selected item carries it, and no other tag', async () => {
    const one = file('one.txt', [red]);
    const two = file('two.txt', [blue, red, plain]);
    select(one, two);
    expect(command('tag-red')).toMatchObject({
      label: 'Remove Red Tag',
      swatch: { color: 6, on: true },
    });
    expect(command('tag-blue')).toMatchObject({ label: 'Add Blue Tag', swatch: { on: false } });
    await run('tag-red');
    expect(tagsOf(one)).toEqual([]);
    expect(tagsOf(two)).toEqual([blue, plain]);
  });

  it('saves with the revision it read, so a change made in Finder meanwhile is not replaced', async () => {
    const one = file('one.txt');
    select(one);
    fileInformation.mockImplementationOnce(async (path: string) => {
      // Finder saves between the read and the save
      stored.get(path)!.revision = 7;
      return { path, tags: [], revision: '1', canEdit: true } as unknown as FileInformation;
    });
    await expect(registry.run(command('tag-red')!)).rejects.toThrow('Reload file information.');
    expect(tagsOf(one)).toEqual([]);
  });

  it('stops at an item whose tags cannot be changed, naming it', async () => {
    const locked = file('locked.txt');
    select(file('one.txt'), locked, file('three.txt'));
    hold(locked, false);
    await expect(registry.run(command('tag-green')!)).rejects.toThrow(
      'The tags of “locked.txt” can’t be changed here.',
    );
    expect(fileInformationUpdate).toHaveBeenCalledTimes(1);
  });

  it('takes 500 items at most, and changes none of a larger selection', async () => {
    select(...Array.from({ length: 501 }, (_, index) => file(`file ${index}.txt`)));
    await expect(registry.run(command('tag-red')!)).rejects.toThrow(
      'Select 500 items or fewer to tag at once.',
    );
    expect(fileInformation).not.toHaveBeenCalled();
  });

  it('is the person’s own choice: a custom action cannot run it', async () => {
    select(file('one.txt'));
    const chosen = command('tag-red')!;
    await expect(
      registry.run({ ...chosen, context: { ...chosen.context, invocation: 'custom-action' } }),
    ).rejects.toThrow('This action cannot run from a custom action. Choose it directly.');
    expect(fileInformationUpdate).not.toHaveBeenCalled();
  });

  it('is found by the palette, and is no row of the menu’s own list', () => {
    select(file('one.txt'));
    const commands = listed();
    const rowIDs = (sections: readonly MenuSection[]): string[] =>
      sections.flatMap((section) =>
        section.entries.flatMap((entry) =>
          entry.kind === 'submenu' ? rowIDs(entry.sections) : [entry.command.id],
        ),
      );
    const rows = rowIDs(contextMenuSections(commands, []));
    expect(rows).toContain('tags');
    for (const tag of colorTags) expect(rows).not.toContain(colorTagID(tag));
    expect(paletteRows(commands, 'red tag', []).rows.map((row) => row.id)).toContain('tag-red');
    expect(paletteRows(commands, 'tag', []).rows.map((row) => row.id)).toEqual(
      expect.arrayContaining(['tags', 'tag-red', 'tag-gray']),
    );
  });
});

describe('the row of colors above a file menu’s list', () => {
  const menu = (focused = false) => {
    const onSelect = vi.fn();
    const view = render(
      <ContextMenuResults
        commands={listed()}
        recent={[]}
        focused={focused}
        onSelect={onSelect}
        onClose={vi.fn()}
      />,
    );
    const row = view.container.querySelector('.context-menu-swatches');
    return { view, onSelect, row, buttons: [...(row?.querySelectorAll('button') ?? [])] };
  };

  it('has seven colors in Finder’s order, each named by what it will do', () => {
    select(file('one.txt', [red]), file('two.txt', [red, blue]));
    const { row, buttons } = menu();
    expect(row?.getAttribute('role')).toBe('group');
    expect(row?.getAttribute('aria-label')).toBe('Tags');
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Remove Red Tag',
      'Add Orange Tag',
      'Add Yellow Tag',
      'Add Green Tag',
      'Add Blue Tag',
      'Add Purple Tag',
      'Add Gray Tag',
    ]);
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual([
      'true',
      'false',
      'false',
      'false',
      'false',
      'false',
      'false',
    ]);
    expect(buttons.map((button) => button.firstElementChild?.className)).toEqual(
      [6, 7, 5, 2, 4, 3, 1].map((color) => 'tag-dot tag-color-' + color),
    );
  });

  it('runs the color’s command when pressed, and stays out of the keyboard’s way', () => {
    select(file('one.txt'));
    const { buttons, onSelect } = menu();
    expect(buttons.every((button) => button.tabIndex === -1)).toBe(true);
    fireEvent.click(buttons[4]!);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'tag-blue' }));
  });

  it('gives way to search results, which list the color by its label', () => {
    select(file('one.txt'));
    const { view } = menu();
    fireEvent.change(view.getByRole('combobox'), { target: { value: 'purple' } });
    expect(view.container.querySelector('.context-menu-swatches')).toBeNull();
    expect(view.getByRole('option', { name: /Add Purple Tag/ })).toBeTruthy();
  });

  it('is absent from a menu without a selection and from a menu of a few fixed choices', () => {
    context = { ...context, selection: [] };
    expect(menu().row).toBeNull();
    cleanup();
    select(file('one.txt'));
    expect(menu(true).row).toBeNull();
  });
});
