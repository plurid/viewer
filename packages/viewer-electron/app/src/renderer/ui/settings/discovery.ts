import { tr } from '@/domain/language/text';
import type { SettingDefinition } from '@/domain/preferences/catalog';
import { providerKinds, providerPresets } from '@/domain/models/providers';
import type { ApplicationSettings } from '@/domain/services';
import { commonSearchExclusions } from '@/domain/search/exclusions';

const contains = (texts: readonly string[], typed: string) =>
  texts.join(' ').toLowerCase().includes(typed);
/**
 * The settings whose words hold what is typed, those found in the person's own language before
 * those only their English words find. A section keeps its rows together, under one heading.
 */
export function settingsMatching(
  definitions: readonly SettingDefinition[],
  query: string,
): SettingDefinition[] {
  const typed = query.trim().toLowerCase();
  const found = definitions.flatMap((definition) => {
    const texts = [
      definition.label,
      definition.category,
      definition.detail ?? '',
      definition.section ?? '',
    ].filter(Boolean);
    const own = contains(
      texts.map((text) => tr(text)),
      typed,
    );
    if (!own && !contains(texts, typed)) return [];
    return [{ definition, own, group: definition.section ?? definition.path }];
  });
  const leading = new Set(found.filter(({ own }) => own).map(({ group }) => group));
  return [
    ...found.filter(({ group }) => leading.has(group)),
    ...found.filter(({ group }) => !leading.has(group)),
  ].map(({ definition }) => definition);
}

/** Categories whose settings live in dedicated editors, offered when a search matches them. */
export function settingsDiscovery(settings: ApplicationSettings, query: string) {
  return [
    {
      category: 'Search',
      terms:
        'indexed locations exclude exclusions skip dependency folders Python environments caches content indexing saved searches offline drives ' +
        [...settings.search.exclusions, ...commonSearchExclusions].join(' '),
    },
    {
      category: 'Actions',
      terms:
        'recipes rename template year author title publisher book pdf epub instructions import export ' +
        settings.recipes.map((recipe) => recipe.name).join(' '),
    },
    {
      category: 'Models',
      terms:
        'api key credentials provider endpoint local model reasoning effort ' +
        providerKinds.map((kind) => providerPresets[kind].name).join(' ') +
        ' ' +
        settings.providers.map((provider) => provider.name + ' ' + provider.model).join(' '),
    },
    {
      category: 'Agents',
      terms:
        'allow local agent clients mcp token client authorization folders scope agent configuration',
    },
    {
      category: 'Speech',
      terms:
        'dictation voice microphone audio whisper language install download transcription push to talk',
    },
    { category: 'Terminals', terms: 'shell profiles environment tmux iterm external terminal' },
    {
      category: 'Themes',
      terms:
        // eslint-disable-next-line no-restricted-syntax -- British spelling finds it too
        'theme colours colors accent palette dark light iterm vs code import syntax highlighting',
    },
    { category: 'Configuration', terms: 'jsonc config file validate changes import export reset' },
    { category: 'Privacy', terms: 'privacy policy sharing data retention support email tracking' },
    {
      category: 'Permissions',
      terms: 'folder files access grant revoke sandbox privacy disk volume',
    },
    {
      category: 'Shortcuts',
      terms:
        'keyboard hotkeys commands bindings prefix leader tmux chord sequence which-key keymap ctrl+b',
    },
    // a category is found by its own name too: "shortcut" finds Shortcuts (2026-10-23)
  ].filter(
    (item) =>
      query && contains([item.category, tr(item.category), item.terms], query.trim().toLowerCase()),
  );
}
