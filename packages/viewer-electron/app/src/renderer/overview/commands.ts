import type { CommandDefinition } from '@/renderer/commands/registry';
import type { WindowScopes } from '@/renderer/commands/window-commands/scope';

export function overviewCommands({ actions, windowScope }: WindowScopes): CommandDefinition[] {
  return [
    {
      id: 'open-overview',
      label: 'File Overview',
      group: 'Files',
      icon: 'data',
      aliases: ['dashboard', 'insights', 'tidy', 'clean up', 'what needs attention', 'space'],
      when: (context) => actions.ready && windowScope(context),
      run: () => actions.workspace.openOverview(),
    },
  ];
}
