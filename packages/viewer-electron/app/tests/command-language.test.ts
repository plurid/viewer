import { afterEach, describe, expect, it } from 'vitest';
import { setCatalog, text } from '@/domain/language/text';
import type { CommandContext, CommandDefinition } from '@/renderer/commands/registry';
import { CommandRegistry, commandName } from '@/renderer/commands/registry';

const context: CommandContext = {
  scope: 'window',
  workspaceID: 'w',
  selection: [],
  clipboard: null,
  jobs: [],
};
const command = (id: string, label: CommandDefinition['label'], enabled = true) => ({
  id,
  label,
  group: 'Files',
  aliases: ['bin'],
  detail: 'Moves the selection',
  unavailable: 'Select a file first.',
  when: () => enabled,
  run: () => {},
});
function commands() {
  const registry = new CommandRegistry();
  registry.register('window', {
    context: () => context,
    definitions: () => [
      command('trash', 'Move to Trash'),
      command('open', () => text('Open {name}', { name: 'a.txt' })),
      command('rename', 'Rename', false),
    ],
  });
  return Object.fromEntries(registry.discover().map((item) => [item.id, item]));
}
afterEach(() => setCatalog());

describe('a command’s name in another language', () => {
  it('is only its label in English', () => {
    expect(commands().trash).toMatchObject({ label: 'Move to Trash', aliases: ['bin'] });
    expect(commands().trash).not.toHaveProperty('english');
  });

  it('is shown translated, and keeps its English for typed lines and search', () => {
    setCatalog({
      language: 'ro',
      texts: {
        'Move to Trash': 'Mută în Coș',
        'Open {name}': 'Deschide {name}',
        'Select a file first.': 'Selectează mai întâi un fișier.',
      },
      counted: {},
    });
    const { trash, open, rename } = commands();
    expect(trash).toMatchObject({ label: 'Mută în Coș', aliases: ['Move to Trash', 'bin'] });
    expect(commandName(trash!)).toBe('Move to Trash');
    expect(open!.label).toBe('Deschide a.txt');
    expect(commandName(open!)).toBe('Open a.txt');
    expect(rename).toMatchObject({
      label: 'Rename',
      reason: 'Selectează mai întâi un fișier.',
      detail: 'Moves the selection',
    });
  });
});
