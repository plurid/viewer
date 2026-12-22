import { tr } from '@/domain/language/text';
import {
  displayedSidebarLocations,
  moveSidebarLocation,
} from '@/domain/preferences/sidebar-locations';
import { addFavorite, changePreferences, getState, removeFavorite } from '@/renderer/state/store';
import { forgetFile, openRecentFile } from '@/renderer/state/recent-files';
import type { CommandContext, CommandDefinition } from '@/renderer/commands/registry';
import { parentPath } from '@/domain/workspaces/planes';
import type { WindowScopes } from './scope';
import { effectiveWindowUI } from '@/renderer/state/effective-ui';
import { changeSetting } from './settings';

/** Sidebar shortcuts and sections. */
export function sidebarCommands({
  actions,
  state,
  space,
  sidebar,
  shortcut,
}: WindowScopes): CommandDefinition[] {
  const recentFile = (context: CommandContext) =>
    sidebar(context) && context.sidebar?.section === 'files' && !!context.sidebar.path;
  const commands: CommandDefinition[] = [
    {
      id: 'recent-file-open',
      label: 'Open',
      group: 'Sidebar',
      icon: 'file',
      when: recentFile,
      run: (context) =>
        openRecentFile(actions.workspace, context.sidebar!.path!, {
          paneID: context.paneID,
          workspaceID: context.workspaceID,
        }),
    },
    {
      id: 'recent-file-folder',
      label: 'Open Enclosing Folder',
      group: 'Sidebar',
      icon: 'folder',
      when: recentFile,
      run: (context) =>
        actions.workspace.openPath(parentPath(context.sidebar!.path!), {
          paneID: context.paneID,
          workspaceID: context.workspaceID,
          directory: true,
        }),
    },
    {
      id: 'recent-file-forget',
      label: 'Remove from Recent Files',
      group: 'Sidebar',
      icon: 'close',
      when: recentFile,
      run: (context) => forgetFile(context.sidebar!.path!),
    },
    {
      id: 'shortcut-open',
      label: 'Open Folder',
      group: 'Sidebar',
      icon: 'folder',
      when: shortcut,
      run: (context) =>
        actions.workspace.openPath(context.sidebar!.path!, {
          paneID: context.paneID,
          workspaceID: context.workspaceID,
          modelRequest: context.modelRequest,
          directory: true,
        }),
    },
    {
      id: 'shortcut-new-root',
      label: 'Open in New Root Plane',
      group: 'Sidebar',
      icon: 'planes',
      aliases: ['np', 'root'],
      when: (context) => shortcut(context) && actions.ready && space.panes.length < 200,
      run: (context) =>
        actions.workspace.newRootFolder({
          path: context.sidebar!.path!,
          paneID: context.paneID,
          workspaceID: context.workspaceID,
        }),
    },
    {
      id: 'shortcut-rename',
      label: 'Rename Shortcut…',
      group: 'Sidebar',
      icon: 'rename',
      aliases: ['rn'],
      when: shortcut,
      run: (context) => actions.renameShortcut(context.sidebar!.path!, context.sidebar!.name!),
    },
    {
      id: 'shortcut-favorite',
      label: 'Add to Favorites',
      group: 'Sidebar',
      icon: 'star',
      when: (context) =>
        shortcut(context) &&
        !state.saved.favorites.some((item) => item.path === context.sidebar!.path),
      run: (context) => addFavorite(context.sidebar!.path!, context.sidebar!.name!),
    },
    {
      id: 'shortcut-remove',
      label: 'Remove from Favorites',
      group: 'Sidebar',
      icon: 'close',
      when: (context) => shortcut(context) && context.sidebar!.section === 'favorites',
      run: (context) => removeFavorite(context.sidebar!.path!),
    },
    {
      id: 'shortcut-hide',
      label: 'Hide Location',
      group: 'Sidebar',
      icon: 'eye',
      when: (context) => shortcut(context) && context.sidebar!.section === 'locations',
      run: (context) =>
        changePreferences((ui) => ({
          ...ui,
          sidebar: { ...ui.sidebar, hidden: [...ui.sidebar.hidden, context.sidebar!.path!] },
        })),
    },
    {
      id: 'section-collapse',
      label: (context) =>
        state.saved.ui.sidebar.collapsed.includes(context.sidebar!.section)
          ? tr('Expand Section')
          : tr('Collapse Section'),
      group: 'Sidebar',
      icon: 'down',
      when: sidebar,
      run: (context) =>
        changePreferences((ui) => ({
          ...ui,
          sidebar: {
            ...ui.sidebar,
            collapsed: ui.sidebar.collapsed.includes(context.sidebar!.section)
              ? ui.sidebar.collapsed.filter((item) => item !== context.sidebar!.section)
              : [...ui.sidebar.collapsed, context.sidebar!.section],
          },
        })),
    },
  ];
  for (const direction of [-1, 1]) {
    commands.push({
      id: `section-${direction < 0 ? 'up' : 'down'}`,
      label: () => tr('Move Section {value}', { value: direction < 0 ? tr('Up') : tr('Down') }),
      group: 'Sidebar',
      icon: direction < 0 ? 'up' : 'down',
      when: (context) =>
        sidebar(context) &&
        state.saved.ui.sidebar.order.indexOf(context.sidebar!.section) + direction >= 0 &&
        state.saved.ui.sidebar.order.indexOf(context.sidebar!.section) + direction <
          state.saved.ui.sidebar.order.length,
      run: (context) =>
        changePreferences((ui) => {
          const order = [...ui.sidebar.order];
          const index = order.indexOf(context.sidebar!.section);
          const a = order[index],
            b = order[index + direction];
          if (a === undefined || b === undefined) return ui;
          order[index] = b;
          order[index + direction] = a;
          return { ...ui, sidebar: { ...ui.sidebar, order } };
        }),
    });
    const ordered = (context: CommandContext) =>
      context.sidebar!.section === 'favorites'
        ? getState().saved.favorites.map((item) => item.path)
        : displayedSidebarLocations(
            effectiveWindowUI(getState()).sidebar,
            getState().bootstrap.locations,
          );
    commands.push({
      id: `shortcut-${direction < 0 ? 'up' : 'down'}`,
      label: () => tr('Move Shortcut {value}', { value: direction < 0 ? tr('Up') : tr('Down') }),
      group: 'Sidebar',
      icon: direction < 0 ? 'up' : 'down',
      when: (context) => {
        if (!shortcut(context) || context.sidebar!.section === 'recents') return false;
        const index = ordered(context).indexOf(context.sidebar!.path!);
        return index >= 0 && index + direction >= 0 && index + direction < ordered(context).length;
      },
      run: (context) => {
        const order = ordered(context);
        const index = order.indexOf(context.sidebar!.path!);
        if (index < 0) return;
        const before = direction < 0 ? order[index - 1] : order[index + 2];
        if (context.sidebar!.section === 'favorites')
          addFavorite(context.sidebar!.path!, context.sidebar!.name!, before);
        else {
          const state = getState();
          const next = moveSidebarLocation(
            effectiveWindowUI(state).sidebar,
            state.bootstrap.locations,
            context.sidebar!.path!,
            before,
          );
          if (next) return changeSetting('ui.sidebar.locations', next);
        }
      },
    });
  }
  return commands;
}
