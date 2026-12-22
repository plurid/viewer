import { tr } from '@/domain/language/text';
import { plural } from '@/domain/plural';
import type { CommandContext, CommandDefinition } from '@/renderer/commands/registry';
import { editingPlane } from '@/renderer/editing/planes';
import type { WindowScopes } from './scope';
import { saveAll } from '@/renderer/editing/unsaved';
import { announce } from '@/renderer/state/store';

/** What Save all did, said briefly. */
export function savedText(result: { saved: number; failed: number; unnamed: number }): string {
  const parts = [
    result.saved
      ? tr('Saved {count}', { count: plural(result.saved, 'file') })
      : tr('Nothing to save'),
    result.failed ? tr('{failed} not saved', { failed: result.failed }) : '',
    result.unnamed
      ? result.unnamed === 1
        ? tr('{unnamed} scratch plane has no file yet', { unnamed: result.unnamed })
        : tr('{unnamed} scratch planes have no file yet', { unnamed: result.unnamed })
      : '',
  ].filter(Boolean);
  return parts.join(' · ') + '.';
}

/**
 * TEXT: editing a previewed file where it is, and scratch planes of unsaved text. Each
 * acts on the plane's own editing, so a command a plane does not offer is not shown. None is an
 * agent command (`agent-safety.ts`): agents neither write text nor save it.
 */
export function textCommands({
  actions,
  space,
  windowScope,
  paneScope,
}: WindowScopes): CommandDefinition[] {
  const plane = (context: CommandContext) => editingPlane(context.paneID);
  return [
    {
      id: 'new-scratch-plane',
      label: 'New Scratch Plane',
      group: 'Text',
      icon: 'file',
      aliases: ['scratch', 'untitled', 'new text', 'note', 'buffer'],
      shortcut: '⌘T',
      when: (context) =>
        ['window', 'workspace', 'folder', 'files', 'preview'].includes(context.scope) &&
        actions.ready &&
        space.panes.length < 200,
      run: () => actions.workspace.newScratch(),
    },
    {
      id: 'edit-file',
      unavailable: tr('Open a text preview that supports editing.'),
      label: 'Edit Text',
      group: 'Text',
      icon: 'pencil',
      aliases: ['edit', 'modify'],
      shortcut: '⌘E',
      when: (context) => paneScope(context) && !!plane(context)?.edit,
      run: (context) => plane(context)?.edit?.(),
    },
    {
      id: 'save-file',
      unavailable: tr('Open a text editor with changes to save.'),
      label: 'Save',
      group: 'Text',
      icon: 'check',
      shortcut: '⌘S',
      when: (context) => paneScope(context) && !!plane(context)?.save,
      run: async (context) => {
        await plane(context)?.save?.();
      },
    },
    {
      id: 'save-file-as',
      label: 'Save As…',
      group: 'Text',
      icon: 'copy',
      shortcut: '⇧⌘S',
      when: (context) => paneScope(context) && !!plane(context)?.saveAs,
      run: async (context) => {
        await plane(context)?.saveAs?.();
      },
    },
    {
      id: 'save-all',
      label: 'Save All',
      group: 'Text',
      icon: 'check',
      aliases: ['wa', 'save everything'],
      when: (context) => windowScope(context) && actions.ready,
      run: async () => {
        announce(savedText(await saveAll()));
      },
    },
    {
      id: 'revert-file',
      label: 'Revert to Saved…',
      group: 'Text',
      icon: 'restore',
      aliases: ['discard changes', 'undo all'],
      when: (context) => paneScope(context) && !!plane(context)?.revert,
      run: (context) => plane(context)?.revert?.(),
    },
    {
      id: 'done-editing',
      label: 'Done Editing',
      group: 'Text',
      icon: 'eye',
      aliases: ['stop editing', 'read'],
      when: (context) => windowScope(context) && !!plane(context)?.done,
      run: (context) => plane(context)?.done?.(),
    },
  ];
}
