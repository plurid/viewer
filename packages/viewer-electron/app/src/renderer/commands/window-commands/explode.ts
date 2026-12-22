import { tr } from '@/domain/language/text';
import { plural } from '@/domain/plural';
import { activeWorkspace, announce, getState } from '@/renderer/state/store';
import type { CommandDefinition } from '@/renderer/commands/registry';
import type { WindowScopes } from './scope';

/**
 * Explode folder: the active files plane's subfolders, and theirs to the depth asked,
 * as linked planes around it, in one undo step; Collapse closes them again.
 */
export function explodeCommands({ actions, windowScope }: WindowScopes): CommandDefinition[] {
  // read when a command is asked: the list is built once per change of saved state
  const current = () => {
    const space = activeWorkspace();
    const active = space.panes.find((pane) => pane.id === getState().activePane);
    // from the plane exploded, or from one of the planes it opened
    const exploded =
      active?.type === 'folder'
        ? space.panes.some((pane) => pane.type === 'folder' && pane.exploded === active.id)
          ? active.id
          : active.exploded
        : undefined;
    return { active, exploded };
  };
  const folder = (context: Parameters<CommandDefinition['when']>[0]) =>
    windowScope(context) && actions.ready && current().active?.type === 'folder';
  return [
    ...([1, 2, 3] as const).map((depth): CommandDefinition => ({
      id: depth === 1 ? 'explode-folder' : `explode-folder.${depth}`,
      label: depth === 1 ? tr('Explode Folder') : tr('Explode Folder, {depth} Levels', { depth }),
      group: 'Folder',
      icon: 'folder',
      detail: tr('Its subfolders as linked planes'),
      aliases: ['explode', 'expand', 'tree', 'subfolders', 'spread'],
      when: folder,
      run: async () => {
        const { active } = current();
        if (active?.type !== 'folder') return;
        const opened = await actions.workspace.explode(active.id, depth);
        if (opened) announce(tr('Opened {count} as planes.', { count: plural(opened, 'folder') }));
      },
    })),
    {
      id: 'collapse-folder',
      label: 'Collapse Exploded Folders',
      group: 'Folder',
      icon: 'close',
      aliases: ['collapse', 'implode', 'fold'],
      when: (context) => windowScope(context) && actions.ready && !!current().exploded,
      run: () => {
        const { exploded } = current();
        if (exploded) actions.workspace.collapse(exploded);
      },
    },
  ];
}
