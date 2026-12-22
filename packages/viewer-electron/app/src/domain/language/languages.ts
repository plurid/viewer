import type { Catalog } from './text';

/** The languages Viewer's interface has, by their BCP 47 tag. English is the code's own. */
export const interfaceLanguages = ['en', 'ro'] as const;
export type InterfaceLanguage = (typeof interfaceLanguages)[number];
export const languageChoices = ['system', ...interfaceLanguages] as const;
export type LanguageChoice = (typeof languageChoices)[number];

/** The interface's language: the chosen one, or the first of macOS's languages Viewer has. */
export function interfaceLanguage(
  choice: LanguageChoice,
  systemLanguages: readonly string[],
): InterfaceLanguage {
  if (choice !== 'system') return choice;
  for (const tag of systemLanguages) {
    const base = tag.toLowerCase().split(/[-_]/)[0];
    const found = interfaceLanguages.find((language) => language === base);
    if (found) return found;
  }
  return 'en';
}

/** A language's texts, loaded only when it is used; English needs none. */
export async function loadCatalog(language: string): Promise<Catalog | undefined> {
  return language === 'ro' ? (await import('./romanian')).romanian : undefined;
}
