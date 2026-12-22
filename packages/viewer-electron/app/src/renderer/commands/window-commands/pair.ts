import { tr } from '@/domain/language/text';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import { baseName } from '@/domain/workspaces/planes';
import { macToServerCommands } from '@/renderer/remote/transfer-commands';
import { startPlaneHints } from '@/renderer/keys/PlaneHints';
import {
  activeWorkspace,
  announce,
  navigate,
  pairOf,
  pairPanes,
  setPairSync,
  unpairPane,
} from '@/renderer/state/store';
import type { CommandContext, CommandDefinition } from '@/renderer/commands/registry';
import type { WindowScopes } from './scope';

/**
 * A COMMANDER'S PAIR: two files planes as Norton's and Midnight's two panels. View side
 * by side (or stacked) pairs the planes it shows, Pair with… any two; ⌃⌘C and ⌃⌘X copy and move
 * the selection to the other, swap trades their folders, and the two may follow each other into
 * subfolders. Not ⌘F5/F6: ⌃⌘ with the letter one already knows for copy and cut.
 */
export function pairCommands({ actions, paneScope }: WindowScopes): CommandDefinition[] {
  const partner = (context: CommandContext) =>
    context.paneID && context.folder ? pairOf(context.paneID) : undefined;
  const paired = (context: CommandContext) => paneScope(context) && !!partner(context);
  // to a server's plane the commands of `macToServerCommands` copy and move instead
  const chosen = (context: CommandContext) =>
    paired(context) &&
    context.selection.length > 0 &&
    !hasRemoteLocationScheme(partner(context)?.path ?? '');
  const transfer = (kind: 'copy' | 'move') => async (context: CommandContext) => {
    const other = partner(context);
    if (!other) return;
    await window.viewer.operate({
      kind,
      sources: context.selection.map((entry) => entry.path),
      destination: other.path,
    });
  };
  const command = (definition: Omit<CommandDefinition, 'group'>): CommandDefinition => ({
    ...definition,
    group: 'Pair',
  });
  return [
    command({
      id: 'copy-to-pair',
      label: (context) =>
        tr('Copy to {value}', {
          value: baseName(partner(context)?.path ?? '') || tr('the Other Folder'),
        }),
      icon: 'copy',
      aliases: ['copy to other', 'commander', 'f5'],
      shortcut: '⌃⌘C',
      when: chosen,
      run: transfer('copy'),
    }),
    command({
      id: 'move-to-pair',
      label: (context) =>
        tr('Move to {value}', {
          value: baseName(partner(context)?.path ?? '') || tr('the Other Folder'),
        }),
      icon: 'move',
      aliases: ['move to other', 'commander', 'f6'],
      shortcut: '⌃⌘X',
      when: chosen,
      run: transfer('move'),
    }),
    command({
      id: 'swap-pair-folders',
      label: 'Swap the Pair’s Folders',
      icon: 'side-by-side',
      aliases: ['swap panels', 'exchange', 'commander'],
      when: paired,
      run: (context) => {
        const other = partner(context);
        const here = context.folder;
        if (!other || !here) return;
        navigate(here.id, other.path, true);
        navigate(other.id, here.path, true);
      },
    }),
    command({
      id: 'focus-pair',
      label: 'The Other Folder of the Pair',
      icon: 'right',
      aliases: ['other panel', 'switch panel', 'tab', 'commander'],
      when: paired,
      run: (context) => {
        const other = partner(context);
        if (other) actions.workspace.focusPane(other.id, { activate: true });
      },
    }),
    command({
      id: 'pair-sync',
      label: (context) =>
        context.folder?.pairSync
          ? tr('Stop Following Each Other')
          : tr('Follow Each Other into Folders'),
      icon: 'link',
      aliases: ['sync navigation', 'synchronise', 'commander'],
      when: paired,
      run: (context) => {
        if (context.paneID) setPairSync(context.paneID, !context.folder?.pairSync);
      },
    }),
    command({
      id: 'pair-with',
      label: 'Pair With…',
      icon: 'side-by-side',
      aliases: ['pair', 'commander', 'dual pane'],
      when: (context) => paneScope(context) && !!context.folder,
      run: (context) => {
        const id = context.paneID;
        if (!id) return;
        // the planes in view, labelled: the one chosen pairs with this one
        startPlaneHints((chosen) => {
          const other = activeWorkspace().panes.find((pane) => pane.id === chosen);
          if (other?.type !== 'folder' || other.id === id)
            announce(tr('Choose another files plane to pair with.'));
          else pairPanes(id, other.id);
        });
      },
    }),
    command({
      id: 'unpair',
      label: 'Unpair',
      icon: 'close',
      aliases: ['unpair', 'commander'],
      when: paired,
      run: (context) => {
        if (context.paneID) unpairPane(context.paneID);
      },
    }),
    command({
      id: 'select-by-pattern',
      label: 'Select by Pattern…',
      icon: 'check',
      aliases: ['select group', 'glob', 'wildcard', 'commander'],
      shortcut: '⌃⌘=',
      when: (context) => paneScope(context) && !!context.folder,
      run: () => actions.palette('line', 'select '),
    }),
    command({
      id: 'deselect-by-pattern',
      label: 'Deselect by Pattern…',
      icon: 'close',
      aliases: ['unselect group', 'glob', 'wildcard', 'commander'],
      shortcut: '⌃⌘-',
      when: (context) => paneScope(context) && !!context.folder,
      run: () => actions.palette('line', 'deselect '),
    }),
    ...macToServerCommands(paneScope),
  ];
}
