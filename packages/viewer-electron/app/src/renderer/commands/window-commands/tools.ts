import { tr } from '@/domain/language/text';
import { basketEntries, addToBasket, saveCollection } from '@/renderer/state/store';
import { sourceVersion } from '@/domain/files/inspection';
import type { CommandDefinition } from '@/renderer/commands/registry';
import type { WindowScopes } from './scope';
import { openZotero } from '@/renderer/workspace/zotero';
import { sendWindowEvent } from '@/renderer/app/window-events';

/** File tools, inspection dialogs and action tasks. */
export function toolsCommands({
  actions,
  state,
  space,
  windowScope,
  paneScope,
}: WindowScopes): CommandDefinition[] {
  const commands: CommandDefinition[] = [
    {
      id: 'tool-library',
      label: 'Tool Library',
      group: 'Workspace',
      icon: 'command',
      aliases: ['plugins', 'generated tools', 'manage tools', 'canvases'],
      detail: tr('Open, duplicate and manage tools built in your conversations.'),
      when: windowScope,
      run: (context) => actions.workspace.openToolLibrary(context.paneID),
    },
    {
      id: 'personal-backup',
      label: 'Backup and Restore…',
      group: 'Workspace',
      icon: 'file',
      aliases: ['portable', 'backup', 'restore', 'move computer'],
      detail: tr('Workspaces, notes, unsaved text and personal preferences.'),
      when: () => !!actions.backup,
      run: () => actions.backup?.(),
    },
    {
      id: 'capabilities',
      label: 'What Can I Do Here?',
      group: 'Help',
      icon: 'help',
      aliases: ['help', 'discover', 'pin', 'customize toolbar', 'available actions'],
      detail: tr('Find actions, shortcuts and pinned tools for the current selection.'),
      when: () => !!actions.capabilities,
      run: (context) => actions.capabilities?.(context),
    },
    {
      id: 'related-files',
      label: 'Related Files…',
      group: 'Files',
      icon: 'link',
      aliases: ['provenance', 'dependencies', 'source links', 'relationships'],
      when: (context) => context.selection.length > 0 || !!context.path,
      run: (context) => {
        const paths = context.selection.length
          ? context.selection.map((file) => file.path)
          : context.path
            ? [context.path]
            : [];
        sendWindowEvent('viewer:relationships', { paths, paneID: context.paneID });
      },
    },
    {
      id: 'workflows',
      label: 'Workflows…',
      group: 'Workspace',
      icon: 'file',
      aliases: ['pipeline', 'run workflow', 'workflow file'],
      when: (context) => !['workspace', 'sidebar'].includes(context.scope),
      run: (context) => {
        const [only] = context.selection;
        const file =
          context.selection.length === 1 && only && /(?:^|\.)workflow\.jsonc$/.test(only.name)
            ? only.path
            : undefined;
        sendWindowEvent('viewer:workflows', { context, file });
      },
    },
    {
      id: 'add-to-basket',
      label: 'Add to Basket',
      group: 'Files',
      icon: 'check',
      aliases: ['collect', 'basket', 'keep selection'],
      when: (context) => context.selection.length > 0,
      run: (context) => {
        basketEntries(context.selection);
      },
    },
    {
      id: 'collections',
      label: 'Collections and Basket…',
      group: 'Workspace',
      icon: 'folder',
      aliases: ['collection', 'basket', 'virtual folder'],
      when: windowScope,
      run: () => {
        sendWindowEvent('viewer:collections');
      },
    },
    {
      id: 'zotero-library',
      label: 'Open Zotero Library',
      group: 'Workspace',
      icon: 'folder',
      detail: tr('Browse references in the Zotero desktop app on this computer.'),
      aliases: ['citations', 'bibliography', 'research'],
      humanOnly: true,
      when: (context) => windowScope(context) && actions.ready,
      run: () => openZotero(actions.workspace),
    },
    {
      id: 'basket-all-query',
      label: 'Add All Indexed Matches to Basket',
      group: 'Files',
      icon: 'search',
      aliases: ['all results', 'snapshot selection'],
      when: (context) =>
        !!space.panes.find((pane) => pane.id === context.paneID && pane.type === 'search'),
      run: async (context) => {
        const pane = space.panes.find((pane) => pane.id === context.paneID);
        if (pane?.type !== 'search') return;
        const snapshot = await window.viewer.querySnapshot({
          query: pane.query,
          root: pane.allLocations ? undefined : pane.path,
          content: pane.content ?? false,
          recursive: pane.recursive ?? true,
        });
        addToBasket(
          snapshot.entries.map((entry) => ({ path: entry.path, version: sourceVersion(entry) })),
        );
      },
    },
    {
      id: 'save-smart-folder',
      label: 'Save as Smart Folder',
      group: 'Files',
      icon: 'search',
      aliases: ['smart folder', 'live collection', 'saved search folder'],
      when: (context) =>
        actions.ready &&
        !!space.panes.find((pane) => pane.id === context.paneID && pane.type === 'search'),
      run: (context) => {
        const pane = space.panes.find((pane) => pane.id === context.paneID);
        if (pane?.type !== 'search') return;
        const sources = pane.allLocations ? state.settings.settings.search.roots : [pane.path];
        if (!sources.length)
          throw new Error(tr('Add an indexed location in Settings → Search first.'));
        const id = crypto.randomUUID();
        // A query collection follows the index, so it stays current like a Finder smart folder.
        saveCollection({
          id,
          name: (pane.name || pane.query).slice(0, 100),
          kind: 'query',
          sources,
          query: pane.query,
          content: pane.content ?? false,
          recursive: pane.recursive ?? true,
        });
        actions.workspace.openCollection(id);
      },
    },
    {
      id: 'find-duplicates',
      label: 'Find Duplicates…',
      group: 'Files',
      icon: 'copy',
      aliases: ['duplicates', 'identical files', 'reclaim space'],
      when: (context) =>
        !['workspace', 'sidebar'].includes(context.scope) &&
        (!!context.directory || context.selection.some((file) => file.directory)),
      run: (context) => {
        const folders = context.selection.filter((file) => file.directory).map((file) => file.path);
        sendWindowEvent(
          'viewer:duplicates',
          folders.length ? folders : context.directory ? [context.directory] : [],
        );
      },
    },
    {
      id: 'compare-locations',
      label: 'Compare Locations…',
      group: 'Files',
      icon: 'columns',
      aliases: ['compare folders', 'diff', 'reconcile'],
      when: (context) => !['workspace', 'sidebar'].includes(context.scope),
      run: (context) => {
        sendWindowEvent(
          'viewer:compare',
          context.selection.length === 2
            ? context.selection.map((file) => file.path)
            : context.directory
              ? [context.directory]
              : [],
        );
      },
    },
    {
      id: 'checkpoints',
      label: 'Content Checkpoints…',
      group: 'App',
      icon: 'file',
      aliases: ['recovery', 'snapshots', 'restore checkpoint'],
      when: windowScope,
      run: () => {
        sendWindowEvent('viewer:checkpoints');
      },
    },
    {
      id: 'inspect-file',
      label: 'Inspect File…',
      group: 'Files',
      icon: 'file',
      aliases: ['facts', 'document metadata', 'pages', 'dimensions'],
      when: (context) =>
        context.selection.length === 1 ||
        (!context.selection.length &&
          (!!context.subject || (context.scope === 'preview' && !!context.path))),
      run: (context) => {
        const path = context.selection[0]?.path || context.subject?.path || context.path;
        if (path) sendWindowEvent('viewer:inspect', path);
      },
    },
    {
      id: 'plane-notes',
      label: 'Plane Notes…',
      group: 'Plane',
      icon: 'file',
      aliases: ['annotate', 'notes'],
      when: paneScope,
      run: (context) => {
        if (context.paneID) sendWindowEvent('viewer:notes', context.paneID);
      },
    },
  ];
  commands.push({
    id: 'tasks',
    label: 'Action Tasks…',
    group: 'Actions',
    icon: 'command',
    aliases: ['history', 'proposals'],
    when: windowScope,
    run: () => {
      sendWindowEvent('viewer:tasks');
    },
  });
  return commands;
}
