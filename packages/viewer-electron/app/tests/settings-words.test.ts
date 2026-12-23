/**
 * English words find a setting in every interface language, after what the person's own words find:
 * in the palette, in the settings search and in the Settings window.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setCatalog } from '@/domain/language/text';
import { settingCatalog } from '@/domain/preferences/catalog';
import type { SettingDefinition } from '@/domain/preferences/catalog';
import { defaultSettings } from '@/domain/services';
import { rankCommands } from '@/renderer/commands/registry';
import type { CommandContext, ResolvedCommand } from '@/renderer/commands/registry';
import { paletteRows, settingRows } from '@/renderer/commands/palette-sections';
import { settingsCommands } from '@/renderer/commands/window-commands/settings';
import { initialize } from '@/renderer/state/store';
import { settingsDiscovery, settingsMatching } from '@/renderer/ui/settings/discovery';

const context = {} as CommandContext;
const command = (extra: Partial<ResolvedCommand> & { id: string; label: string }) =>
  ({
    group: 'Settings',
    aliases: [],
    primary: false,
    source: 'window',
    context,
    ...extra,
  }) as ResolvedCommand;
const ids = (rows: readonly ResolvedCommand[]) => rows.map((row) => row.id);

const pages = command({
  id: 'setting.pages',
  label: 'Einschalten: Dunkle Seiten',
  english: 'Turn On: Dark pages',
  detail: 'Vorschau',
  setting: {
    name: 'Dunkle Seiten',
    value: false,
    english: { name: 'Dark pages', category: 'Previews' },
  },
});
// a German name that begins as the English word does
const darkroom = command({
  id: 'setting.darkroom',
  label: 'Einschalten: Darkroom-Modus',
  english: 'Turn On: Red light',
  detail: 'Vorschau',
  setting: {
    name: 'Darkroom-Modus',
    value: false,
    english: { name: 'Red light', category: 'Previews' },
  },
});

describe('English words in another interface language', () => {
  it('find a setting in the palette and the settings search', () => {
    expect(ids(paletteRows([pages], 'dark', []).rows)).toEqual(['setting.pages']);
    expect(ids(settingRows([pages], 'dark pages').rows)).toEqual(['setting.pages']);
    expect(ids(settingRows([pages], 'previews').rows)).toEqual(['setting.pages']);
    expect(ids(settingRows([pages], 'dunkle').rows)).toEqual(['setting.pages']);
    expect(settingRows([pages], 'minimap').rows).toEqual([]);
  });

  it('come after the person’s own words', () => {
    expect(ids(paletteRows([pages, darkroom], 'dark', []).rows)).toEqual([
      'setting.darkroom',
      'setting.pages',
    ]);
    expect(ids(settingRows([pages, darkroom], 'dark').rows)).toEqual([
      'setting.darkroom',
      'setting.pages',
    ]);
  });

  it('pick one choice of a setting, as the person’s own do', () => {
    const choice = (id: string, name: string, english: string, current: boolean) =>
      command({
        id: `setting.look=${id}`,
        label: `Aussehen: ${name}`,
        english: `Appearance: ${english}`,
        setting: {
          name: 'Aussehen',
          choice: name,
          current,
          english: { name: 'Appearance', choice: english },
        },
      });
    const rows = [choice('dark', 'Dunkel', 'Dark', true), choice('light', 'Hell', 'Light', false)];
    expect(ids(paletteRows(rows, 'light', []).rows)).toEqual(['setting.look=light']);
    expect(ids(paletteRows(rows, 'appearance', []).rows)).toEqual(['palette:choices:setting.look']);
  });

  it('find a command after one the person’s own word begins', () => {
    const named = (id: string, label: string, english: string) =>
      command({ id, label, english, group: 'Files', aliases: [english] });
    const rows = [
      named('rename', 'Umbenennen…', 'Rename…'),
      named('renames', 'Liste der Renamings', 'List of changes'),
    ];
    expect(ids(rankCommands(rows, 'renam', []))).toEqual(['renames', 'rename']);
  });
});

describe('the settings themselves', () => {
  const definition = settingCatalog.find((item) => item.kind === 'boolean' && !item.section)!;
  beforeEach(() => {
    initialize({
      home: '/fixtures',
      platform: 'darwin',
      state: null,
      locations: [],
      openPaths: [],
    });
  });
  afterEach(() => setCatalog());

  it('carry their English words only where Viewer speaks another language', () => {
    const find = () =>
      settingsCommands({ windowScope: () => true } as never).find(
        (item) => item.id === 'setting.' + definition.path,
      )!.setting!;
    expect(find().english).toBeUndefined();
    setCatalog({ language: 'de', texts: { [definition.label]: 'Etwas' }, counted: {} });
    expect(find().name).toContain('Etwas');
    expect(find().english).toMatchObject({ category: definition.category });
    expect(find().english!.name).toContain(definition.label);
  });
});

describe('the Settings window’s search', () => {
  afterEach(() => setCatalog());
  const row = (path: string, label: string, section?: string) =>
    ({
      path,
      label,
      section,
      category: 'Previews',
      kind: 'boolean',
    }) as unknown as SettingDefinition;
  const rows = [
    row('a', 'Dark pages'),
    row('b', 'Plain', 'Extras'),
    row('c', 'Red light', 'Extras'),
    row('d', 'Other'),
  ];

  it('lists own-language matches first and keeps a section together', () => {
    setCatalog({
      language: 'de',
      texts: { 'Dark pages': 'Dunkle Seiten', Plain: 'Dark matt', 'Red light': 'Darkroom' },
      counted: {},
    });
    expect(settingsMatching(rows, 'dark').map((item) => item.path)).toEqual(['b', 'c', 'a']);
    expect(settingsMatching(rows, 'light').map((item) => item.path)).toEqual(['c']);
  });

  it('keeps the catalog’s order in English', () => {
    expect(settingsMatching(rows, 'previews').map((item) => item.path)).toEqual([
      'a',
      'b',
      'c',
      'd',
    ]);
  });

  it('finds a page by its name in either language', () => {
    setCatalog({ language: 'de', texts: { Shortcuts: 'Kurzbefehle' }, counted: {} });
    const found = (query: string) =>
      settingsDiscovery(defaultSettings('/fixtures'), query).map((item) => item.category);
    expect(found('kurzbef')).toEqual(['Shortcuts']);
    expect(found('shortcuts')).toEqual(['Shortcuts']);
  });
});
