import { plural } from '@/domain/plural';
import { tr } from '@/domain/language/text';
import type { CommandDefinition } from '@/renderer/commands/registry';
import { recentFileFamily } from '@/domain/files/recent-files';
import type { IconName } from '@/renderer/ui/Icon';
import { openRecentFile } from '@/renderer/state/recent-files';
import { recentFilePrefix } from '@/renderer/commands/palette-sections';
import { baseName, paneTitle, parentPath } from '@/domain/workspaces/planes';
import type { WindowScopes } from './scope';
import {
  definitionSourceNotice,
  definitionWasRemoved,
  linkedDefinition,
  orderedWorkspaces,
} from '@/domain/workspaces/catalog';
import { searchableDefinition } from '@/domain/workspaces/definitions/query';
import { openDefinition } from '@/renderer/state/definitions';
import { homeText } from '@/domain/files/path-label';
import { getState } from '@/renderer/state/store';

/** Dynamic entries: workspaces, open planes, places and saved searches. */
export function catalogCommands({
  actions,
  state,
  space,
  windowScope,
  workspaceScope,
}: WindowScopes): CommandDefinition[] {
  const commands: CommandDefinition[] = [];
  for (const entry of orderedWorkspaces(state.saved)) {
    const definition = linkedDefinition(entry, state.bootstrap.definitions);
    const changed = definition && definition.basis !== entry.definition!.basis;
    const resetID = changed ? `reset-definition:${entry.id}` : undefined;
    commands.push({
      id: `workspace:${entry.id}`,
      label: entry.name,
      group: 'Workspaces',
      detail: changed
        ? tr('{key} · Definition changed', { key: entry.definition!.key })
        : definitionWasRemoved(entry, state.bootstrap.definitions)
          ? (definitionSourceNotice(entry, state.bootstrap.definitions) ??
            tr('Its definition was removed from workspaces.jsonc.'))
          : (definitionSourceNotice(entry, state.bootstrap.definitions) ??
            entry.definition?.key ??
            (entry.panes.length === 1
              ? tr('{count} open plane', { count: entry.panes.length })
              : tr('{count} open planes', { count: entry.panes.length }))),
      icon: entry.id === space.id ? 'check' : 'dock',
      aliases: ['workspace', `switch to ${entry.name}`],
      remember: false,
      relatedID: resetID,
      when: workspaceScope,
      run: () => actions.switchWorkspace(entry.id),
    });
    if (resetID)
      commands.push({
        id: resetID,
        label: 'Reset to Definition…',
        detail: entry.name,
        group: 'Workspaces',
        icon: 'refresh',
        humanOnly: true,
        relatedOnly: true,
        remember: false,
        when: (context) =>
          workspaceScope(context) &&
          (entry.id === space.id || !state.saved.openWindows?.includes(entry.id)),
        run: async () => {
          if (entry.id !== getState().saved.activeWorkspace)
            await actions.switchWorkspace(entry.id);
          if (entry.id === getState().saved.activeWorkspace) actions.workspaceDialog('reset');
        },
      });
  }
  const opened = new Set(
    state.saved.workspaces.flatMap((entry) =>
      linkedDefinition(entry, state.bootstrap.definitions) ? [entry.definition!.key] : [],
    ),
  );
  for (const definition of state.bootstrap.definitions?.definitions ?? []) {
    if (!searchableDefinition(definition) || opened.has(definition.key)) continue;
    const command = definition.planes.find(
      (item) => item.plane.kind === 'terminal' && item.plane.command,
    )?.plane;
    commands.push({
      id: `defined:${definition.key}`,
      label: definition.name,
      detailPath: definition.source === 'found' ? definition.root : undefined,
      badge: definition.source === 'found' ? tr('Found') : undefined,
      group: 'Workspaces',
      icon: 'dock',
      detail:
        definition.source === 'found'
          ? homeText(definition.root, state.bootstrap.home)
          : `${definition.key} · ${definition.remembered ? tr('Remembers ') + plural(definition.remembered.planes, 'plane') : plural(definition.planes.length, 'plane')}${command?.kind === 'terminal' ? ` · ${command.command}` : ''}`,
      aliases: definition.aliases,
      humanOnly: true,
      remember: false,
      when: workspaceScope,
      run: () => openDefinition(definition.key),
    });
  }
  commands.push({
    id: 'edit-workspace-definitions',
    label: 'Edit Workspace Definitions',
    group: 'Workspace',
    icon: 'code',
    aliases: ['workspaces.jsonc', 'defined workspaces'],
    humanOnly: true,
    when: windowScope,
    run: async () => {
      await window.viewer.workspaceDefinitionFile({ kind: 'edit' });
    },
  });
  for (const pane of space.panes)
    commands.push({
      id: `plane:${pane.id}`,
      label: paneTitle(
        pane,
        pane.type === 'collection'
          ? space.collections?.find((item) => item.id === pane.collectionID)?.name
          : undefined,
      ),
      group: 'Open planes',
      detail:
        pane.type === 'note'
          ? tr('Saved note')
          : pane.type === 'scratch'
            ? tr('Unsaved text')
            : pane.path,
      // a file by the same name can be listed under it
      badge: tr('Open plane'),
      aliases: ['plane', 'switch'],
      icon: pane.type === 'folder' ? 'folder' : 'file',
      remember: false,
      when: (context) => windowScope(context) && actions.ready,
      run: () => actions.workspace.focusPane(pane.id, { jump: true }),
    });
  for (const area of space.taskAreas ?? [])
    commands.push({
      id: 'task:' + area.id,
      label: area.name,
      group: 'Tasks',
      detail: area.checkout.path,
      aliases: ['task', 'task area', area.checkout.branch ?? ''],
      icon: 'dock',
      remember: false,
      when: (context) => windowScope(context) && actions.ready,
      run: () => actions.workspace.openTaskArea(area.id),
    });
  const destinations = [
    ...state.saved.favorites,
    ...state.bootstrap.locations.map((item) => ({ ...item, name: tr(item.name) })),
    ...state.saved.recents.map((path) => ({ path, name: baseName(path) })),
  ].filter((item, index, all) => all.findIndex((other) => other.path === item.path) === index);
  for (const item of destinations)
    commands.push({
      id: `location:${item.path}`,
      label: state.saved.ui.sidebar.labels[item.path] || item.name,
      group: 'Places',
      detail: item.path,
      icon: 'folder',
      aliases: ['goto', 'location'],
      remember: false,
      when: windowScope,
      run: (context) =>
        actions.workspace.openPath(item.path, {
          directory: true,
          modelRequest: context.modelRequest,
        }),
    });
  for (const path of state.saved.recentFiles ?? [])
    commands.push({
      id: `${recentFilePrefix}${path}`,
      label: baseName(path),
      group: 'Recent files',
      detail: parentPath(path),
      detailPath: parentPath(path),
      icon: recentFileFamily(baseName(path)) as IconName,
      remember: false,
      when: windowScope,
      run: (context) =>
        openRecentFile(actions.workspace, path, { modelRequest: context.modelRequest }),
    });
  for (const search of state.settings.settings.savedSearches)
    commands.push({
      id: `saved-search:${search.id}`,
      label: search.name,
      group: 'Saved searches',
      aliases: ['search', search.query],
      detail: search.query,
      icon: 'search',
      when: windowScope,
      run: () =>
        actions.workspace.newSearch(
          search.query,
          search.name,
          search.root,
          search.recursive,
          search.content,
        ),
    });
  return commands;
}
