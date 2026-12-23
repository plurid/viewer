import { tr } from '@/domain/language/text';
import { confirmClose } from '@/renderer/editing/unsaved';
import { closePlanes, otherPlanes, rootPlanes } from '@/renderer/commands/closing';
import type { CommandDefinition } from '@/renderer/commands/registry';
import type { WindowScopes } from './scope';
import { activeWorkspace, getState } from '@/renderer/state/store';
import { effectiveWindowSettings } from '@/renderer/state/effective-ui';
import { resolvedShortcut, shortcutGlyphs, withShortcut } from '@/domain/preferences/shortcuts';

/** Why Overview is missing here, in words that name the way back. */
export function overviewUnavailable(docked: boolean): string {
  const settings = effectiveWindowSettings(getState());
  if (docked)
    return tr('A docked plane fills the window. Choose {withShortcut} first.', {
      withShortcut: withShortcut(
        tr('Reveal Space'),
        shortcutGlyphs(resolvedShortcut(settings, 'dock')),
      ),
    });
  const space = activeWorkspace();
  if (!space.panes.length && !space.roots.length) return tr('Open a plane first.');
  return tr('Choose Overview in {withShortcut}.', {
    withShortcut: withShortcut(
      tr('Commands'),
      shortcutGlyphs(resolvedShortcut(settings, 'palette')),
    ),
  });
}

/** Framing, docking, closing and arranging planes in space. */
export function arrangementCommands({
  actions,
  space,
  windowScope,
  paneScope,
}: WindowScopes): CommandDefinition[] {
  const commands: CommandDefinition[] = [
    {
      id: 'overview',
      label: 'Overview',
      group: 'Space',
      icon: 'map',
      aliases: ['minimap', 'navigate space'],
      when: (context) =>
        windowScope(context) &&
        !actions.workspace.isDocked() &&
        (activeWorkspace().panes.length > 0 || activeWorkspace().roots.length > 0),
      unavailable: () => overviewUnavailable(actions.workspace.isDocked()),
      run: () => actions.overview?.(),
    },
    {
      id: 'frame-branch',
      label: 'Frame Branch',
      group: 'Space',
      icon: 'frame',
      aliases: ['focus descendants'],
      when: paneScope,
      run: (context) => actions.workspace.frameGroup(context.paneID!),
    },
    {
      id: 'frame-selected-planes',
      label: 'Frame Selected Planes',
      group: 'Space',
      icon: 'frame',
      when: (context) =>
        windowScope(context) && actions.ready && !!actions.workspace.selectedPaneIDs?.().length,
      run: () => actions.workspace.frameGroup(actions.workspace.selectedPaneIDs()),
    },
    ...(['previous', 'next'] as const).map((direction): CommandDefinition => ({
      id: direction + '-view',
      label: direction === 'previous' ? tr('Previous View') : tr('Next View'),
      group: 'Space',
      icon: 'frame',
      aliases: direction === 'previous' ? ['camera back'] : ['camera forward'],
      when: (context) =>
        windowScope(context) && actions.ready && !!actions.workspace.hasView?.(direction),
      run: () => actions.workspace.travelView(direction),
    })),
    {
      id: 'frame-all',
      label: 'Frame All Planes',
      group: 'Space',
      icon: 'frame',
      aliases: ['fa', 'fit', 'zoom out'],
      shortcut: '⌘0',
      primary: true,
      when: (context) => windowScope(context) && actions.ready && space.panes.length > 0,
      run: actions.workspace.frameAll,
    },
    {
      id: 'consolidate-previews',
      label: 'Consolidate Repeated Previews',
      group: 'Space',
      icon: 'copy',
      aliases: ['duplicates', 'repeated', 'clean previews'],
      detail: tr('Closes duplicate planes'),
      when: (context) =>
        windowScope(context) && actions.ready && actions.workspace.hasRepeatedPreviews(),
      run: actions.workspace.consolidatePreviews,
    },
    {
      id: 'frame-plane',
      label: 'Frame Plane',
      group: 'Plane',
      icon: 'frame',
      aliases: ['fp', 'zoom in'],
      when: paneScope,
      run: (context) => actions.workspace.focusPane(context.paneID!, { jump: true }),
    },
    {
      id: 'parent-plane',
      label: 'Back to Parent Plane',
      group: 'Plane',
      icon: 'parent-plane',
      aliases: ['parent plane', 'back to parent'],
      shortcut: '⌥⌘↑',
      when: (context) => paneScope(context) && !!actions.workspace.parentPaneID(context.paneID!),
      run: (context) => {
        const parent = actions.workspace.parentPaneID(context.paneID!);
        if (parent) actions.workspace.focusPane(parent, { jump: true });
      },
    },
    {
      id: 'view-open-plane',
      label: 'View Open Plane',
      group: 'Files',
      icon: 'link',
      primary: true,
      aliases: ['view linked plane', 'show existing plane', 'vl'],
      when: (context) =>
        !!context.paneID &&
        context.selection.length === 1 &&
        !!context.selection[0] &&
        !!actions.workspace.existingPaneID(context.paneID, context.selection[0]),
      run: (context) => {
        const [entry] = context.selection;
        if (!entry) return;
        const id = actions.workspace.existingPaneID(context.paneID!, entry);
        if (!id) throw new Error(tr('This plane is no longer open.'));
        actions.workspace.focusPane(id, { activate: true, jump: true });
      },
    },
    {
      id: 'dock',
      label: actions.workspace.isDocked() ? tr('Reveal Space') : tr('Dock Plane'),
      group: 'Plane',
      icon: 'dock',
      aliases: ['dk'],
      shortcut: '⌘↵',
      when: paneScope,
      run: (context) => actions.workspace.dock(context.paneID),
    },
    {
      id: 'close-plane',
      label: 'Close Plane',
      group: 'Plane',
      icon: 'close',
      aliases: ['cl'],
      shortcut: '⌥⌘W',
      when: paneScope,
      // planes holding unsaved text ask Save, Don't Save or Cancel first
      run: async (context) => {
        if (await confirmClose(actions.workspace.subtree(context.paneID!)))
          actions.workspace.closePane(context.paneID!);
      },
    },
    {
      id: 'pin-plane',
      label: 'Pin Plane',
      group: 'Plane',
      icon: 'pin',
      aliases: ['keep visible', 'pin note', 'pin check'],
      when: (context) =>
        paneScope(context) &&
        actions.workspace.planePinState(context.paneID!).pinnable &&
        !actions.workspace.planePinState(context.paneID!).pinned,
      run: (context) => {
        if (!actions.workspace.pinPane(context.paneID!))
          throw new Error(tr('This plane cannot be pinned.'));
      },
    },
    {
      id: 'place-plane',
      label: 'Place in Space',
      group: 'Plane',
      icon: 'planes',
      aliases: ['unpin plane'],
      when: (context) =>
        paneScope(context) && actions.workspace.planePinState(context.paneID!).pinned,
      run: async (context) => {
        const result = await actions.workspace.placePane(context.paneID!);
        if (result === 'refused') throw new Error(tr('The plane could not be placed in space.'));
      },
    },
    {
      id: 'collapse-pinned-plane',
      label: 'Collapse Pinned Plane',
      group: 'Plane',
      icon: 'up',
      when: (context) =>
        paneScope(context) &&
        actions.workspace.planePinState(context.paneID!).pinned &&
        !actions.workspace.planePinState(context.paneID!).collapsed,
      run: (context) => {
        actions.workspace.collapsePinnedPane(context.paneID!, true);
      },
    },
    {
      id: 'expand-pinned-plane',
      label: 'Expand Pinned Plane',
      group: 'Plane',
      icon: 'down',
      when: (context) =>
        paneScope(context) && actions.workspace.planePinState(context.paneID!).collapsed,
      run: (context) => {
        actions.workspace.collapsePinnedPane(context.paneID!, false);
      },
    },
    {
      id: 'stack-planes',
      label: 'Stack Selected Planes',
      group: 'Space',
      icon: 'copy',
      aliases: ['stack'],
      when: (context) =>
        windowScope(context) &&
        actions.workspace.selectedPaneIDs().length >= 2 &&
        actions.workspace.selectedPaneIDs().length <= 12,
      run: () => {
        if (!actions.workspace.stackPanes(actions.workspace.selectedPaneIDs()))
          throw new Error(tr('Choose two to twelve unpinned planes to stack.'));
      },
    },
    {
      id: 'unstack-planes',
      label: 'Unstack Planes',
      group: 'Plane',
      icon: 'side-by-side',
      when: (context) =>
        paneScope(context) &&
        actions.workspace.planeStacks().some((stack) => stack.panes.includes(context.paneID!)),
      run: (context) => {
        const stack = actions.workspace
          .planeStacks()
          .find((stack) => stack.panes.includes(context.paneID!));
        if (stack) actions.workspace.unstackPanes(stack.id);
      },
    },
    // vim's :qa and :only, unsaved text asked about first
    {
      id: 'close-all-planes',
      label: 'Close All Planes',
      group: 'Plane',
      icon: 'close',
      aliases: ['qa', 'close all'],
      when: (context) => windowScope(context) && actions.ready && space.panes.length > 0,
      run: async () => {
        await closePlanes(actions.workspace, rootPlanes(actions.workspace));
      },
    },
    {
      id: 'close-other-planes',
      label: 'Close Other Planes',
      group: 'Plane',
      icon: 'close',
      aliases: ['only', 'close others'],
      when: (context) =>
        paneScope(context) && otherPlanes(actions.workspace, context.paneID!).length > 0,
      run: async (context) => {
        await closePlanes(actions.workspace, otherPlanes(actions.workspace, context.paneID!));
      },
    },
    {
      id: 'undo-arrangement',
      label: 'Undo Arrangement',
      group: 'Space',
      icon: 'left',
      aliases: ['ua'],
      shortcut: '⌥⌘Z',
      when: (context) => windowScope(context) && actions.workspace.arrangementHistory().canUndo,
      run: actions.workspace.undo,
    },
    {
      id: 'redo-arrangement',
      label: 'Redo Arrangement',
      group: 'Space',
      icon: 'right',
      aliases: ['ra'],
      shortcut: '⇧⌥⌘Z',
      when: (context) => windowScope(context) && actions.workspace.arrangementHistory().canRedo,
      run: actions.workspace.redo,
    },
    {
      id: 'arrange-horizontal',
      label: 'Arrange Planes Horizontally',
      group: 'Space',
      icon: 'columns',
      aliases: ['ah'],
      when: (context) => windowScope(context) && actions.ready && space.panes.length > 1,
      run: () => actions.workspace.arrange('x'),
    },
    {
      id: 'arrange-vertical',
      label: 'Arrange Planes Vertically',
      group: 'Space',
      icon: 'list',
      aliases: ['av'],
      when: (context) => windowScope(context) && actions.ready && space.panes.length > 1,
      run: () => actions.workspace.arrange('y'),
    },
  ];
  for (const [id, label, axis, icon, splitAlias] of [
    ['view-side-by-side', 'View Side by Side', 'x', 'side-by-side', 'vertical split'],
    ['view-stacked', 'View Stacked', 'y', 'stacked', 'horizontal split'],
  ] as const)
    commands.push({
      id,
      label,
      group: 'View',
      icon,
      aliases: [splitAlias, `view ${splitAlias}`, 'dual pane', 'norton commander'],
      when: (context) => paneScope(context) && !!context.folder && space.panes.length < 200,
      run: (context) => {
        if (!context.paneID || !context.folder) return;
        actions.workspace.splitFolder(
          {
            workspaceID: context.workspaceID,
            paneID: context.paneID,
            path: context.folder.path,
          },
          axis,
        );
      },
    });
  for (const tool of ['rotate', 'scale', 'translate'] as const)
    commands.push({
      id: `space-${tool}`,
      label: () => tr('{value} Space', { value: tr(tool.charAt(0).toUpperCase() + tool.slice(1)) }),
      group: 'Space',
      icon: tool === 'rotate' ? 'refresh' : tool === 'scale' ? 'resize' : 'move',
      when: (context) => windowScope(context) && actions.ready && space.panes.length > 0,
      run: () => actions.spatialTool(tool),
    });
  commands.push({
    id: 'space-done',
    label: 'Finish Spatial Tool',
    group: 'Space',
    icon: 'check',
    primary: true,
    when: (context) => windowScope(context) && actions.tool !== null,
    run: () => actions.spatialTool(null),
  });
  return commands;
}
