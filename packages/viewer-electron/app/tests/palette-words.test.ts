/** ORDINARY WORDS IN ⌘K: what a person types first finds what they mean first. */
import { describe, expect, it } from 'vitest';
import { paletteRows } from '@/renderer/commands/palette-sections';
import type { CommandContext, ResolvedCommand } from '@/renderer/commands/registry';

const context = {} as CommandContext;
const command = (id: string, label: string, aliases: string[] = [], group = 'Files') =>
  ({
    id,
    label,
    aliases,
    group,
    primary: false,
    source: 'window',
    context,
  }) as unknown as ResolvedCommand;
const setting = (id: string, name: string, category: string) =>
  ({
    ...command(id, `Change ${name}…`, [], 'Settings'),
    detail: category,
    setting: { name, value: '17' },
  }) as unknown as ResolvedCommand;
const found = (commands: readonly ResolvedCommand[], query: string) =>
  paletteRows(commands, query, []).rows.map((row) => row.id);

describe('an ordinary word', () => {
  it('finds a command by its name before a family that shares an alias', () => {
    const planes = ['Full Width', 'Half Width', 'Align Left', 'Align Top'].map((label) =>
      command(label, label, ['size & position'], 'Layout'),
    );
    const rows = [...planes, command('sort.size', 'Sort by Size')];
    expect(found(rows, 'size')[0]).toBe('sort.size');
    // the family still answers to it, after
    expect(found(rows, 'size')).toHaveLength(5);
  });

  it('keeps an alias few commands have ahead of a longer name', () => {
    const rows = [
      command('delete-workspace', 'Delete Workspace…', [], 'Workspace'),
      command('trash', 'Move to Trash…', ['tr', 'delete', 'remove']),
    ];
    expect(found(rows, 'delete')[0]).toBe('trash');
  });

  it('leaves out names that only scatter its letters when a setting has it', () => {
    const rows = [
      command('frame-branch', 'Frame Branch', [], 'Space'),
      setting('setting.settings.terminals.fontSize', 'Terminals › Font size', 'Terminals'),
    ];
    expect(found(rows, 'font')).toEqual(['setting.settings.terminals.fontSize']);
  });

  it('leaves out an alias that hides it inside a word when a command begins with it', () => {
    const rows = [
      command('lock', 'Lock', ['immutable']),
      command('overview', 'Tab Overview', [], 'Space'),
    ];
    expect(found(rows, 'tab')).toEqual(['overview']);
    // alone, it is still a way to it
    expect(found(rows.slice(0, 1), 'mutable')).toEqual(['lock']);
  });

  it('says a setting’s category once', () => {
    const rows = paletteRows(
      [
        setting('setting.a', 'Previews › Text size', 'Previews'),
        setting('setting.b', 'Label text size', 'Space'),
      ],
      'text size',
      [],
    ).rows;
    expect(rows.map((row) => row.detail)).toEqual([undefined, 'Space']);
  });
});
