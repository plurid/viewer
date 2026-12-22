import { tr } from '@/domain/language/text';
import { helpPages } from '@/domain/help/pages';
import type { CommandDefinition } from '@/renderer/commands/registry';
import type { WindowScopes } from '@/renderer/commands/window-commands/scope';

/** Help's pages by name: the Help menu chooses the same commands. */
export function helpWindowCommands({ actions, windowScope }: WindowScopes): CommandDefinition[] {
  const when = (context: Parameters<CommandDefinition['when']>[0]) =>
    actions.ready && windowScope(context);
  return [
    {
      id: 'help',
      label: 'Viewer Help',
      group: 'Help',
      icon: 'help',
      aliases: ['guides', 'manual', 'documentation', 'docs', 'how do i'],
      detail: tr('The guides and reference, read from this copy of Viewer.'),
      when,
      run: () => actions.workspace.openHelp(),
    },
    {
      id: 'help-getting-started',
      label: 'Getting Started',
      group: 'Help',
      icon: 'help',
      aliases: ['first steps', 'introduction', 'tutorial'],
      when,
      run: () => actions.workspace.openHelp(helpPages.gettingStarted),
    },
    {
      id: 'help-keyboard-shortcuts',
      label: 'Keyboard Shortcuts',
      group: 'Help',
      icon: 'command',
      aliases: ['keys', 'hotkeys', 'key bindings', 'shortcut list'],
      when,
      run: () => actions.workspace.openHelp(helpPages.shortcuts),
    },
  ];
}
