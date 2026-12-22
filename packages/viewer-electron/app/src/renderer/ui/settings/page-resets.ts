import { tr } from '@/domain/language/text';
import { defaultSettings, type SettingsPatch } from '@/domain/services';
import { normalizePreferences } from '@/domain/preferences/ui';
import { settingValue } from '@/domain/preferences/catalog';

interface PageReset {
  paths: readonly string[];
  detail: string;
}

/** Only preferences owned by the page. Folder and file type overrides are separate user choices. */
const pages: Record<string, PageReset | undefined> = {
  Browsing: {
    paths: [
      'settings.browsing',
      'settings.language',
      'settings.appearance',
      'settings.quit.warnShortcut',
      'settings.git.enabled',
      'ui.list',
    ],
    detail: tr(
      'Browsing, language, appearance, Quit warnings, Git status and list columns return to their defaults. Folder overrides stay.',
    ),
  },
  Space: {
    paths: ['ui.space', 'ui.titlebar', 'settings.tiling', 'settings.tour'],
    detail: tr(
      'Space, window and plane controls, tiling and tour settings return to their defaults.',
    ),
  },
  Previews: {
    paths: ['settings.previews', 'settings.fileOpening.default'],
    detail: tr(
      'Previews and the default way to open files return to their defaults. Rules for individual file types stay.',
    ),
  },
  Editor: {
    paths: ['settings.editor'],
    detail: tr('Every Editor setting goes back to its default.'),
  },
  Terminals: {
    paths: ['settings.terminalFont'],
    detail: tr(
      'The terminal font and its size go back to their defaults. Profiles and programs stay.',
    ),
  },
};

export function pageReset(category: string) {
  const page = pages[category];
  if (!page) return;
  return {
    label:
      category === 'Terminals'
        ? tr('Reset Terminal Font')
        : tr('Reset {category} Defaults', { category: tr(category) }),
    title:
      category === 'Terminals'
        ? tr('Reset the terminal font?')
        : tr('Reset the {category} settings?', { category: tr(category) }),
    detail: page.detail,
    changes(home: string): SettingsPatch[] {
      const defaults = { settings: defaultSettings(home), ui: normalizePreferences() };
      return page.paths.map((path) => ({ path, value: settingValue(defaults, path) }));
    },
  };
}
