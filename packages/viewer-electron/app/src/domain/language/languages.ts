import type { Catalog } from './text';

/**
 * The languages Viewer's interface has, by their BCP 47 tag, each under its own name. English is
 * the code's own; the others are loaded only when they are used.
 */
const languages = {
  en: { name: 'English', load: async (): Promise<Catalog | undefined> => undefined },
  ro: { name: 'Română', load: async () => (await import('./romanian')).romanian },
} as const satisfies Record<string, { name: string; load: () => Promise<Catalog | undefined> }>;

export type InterfaceLanguage = keyof typeof languages;
export const interfaceLanguages = Object.keys(languages) as InterfaceLanguage[];
export const languageChoices: readonly LanguageChoice[] = ['system', ...interfaceLanguages];
export type LanguageChoice = 'system' | InterfaceLanguage;
export const languageName = (language: InterfaceLanguage): string => languages[language].name;

const isInterfaceLanguage = (tag: string): tag is InterfaceLanguage =>
  Object.hasOwn(languages, tag);

/** The tag Viewer has for one of macOS's: `no` and `nn` read Bokmål; Chinese is Simplified only. */
function spoken(tag: string): string {
  const [base = '', ...parts] = tag.toLowerCase().split(/[-_]/);
  if (base === 'no' || base === 'nn') return 'nb';
  if (base === 'zh' && parts.some((part) => ['hant', 'tw', 'hk', 'mo'].includes(part))) return '';
  return base;
}

/** The interface's language: the chosen one, or the first of macOS's languages Viewer has. */
export function interfaceLanguage(
  choice: LanguageChoice,
  systemLanguages: readonly string[],
): InterfaceLanguage {
  if (choice !== 'system') return choice;
  return systemLanguages.map(spoken).find(isInterfaceLanguage) ?? 'en';
}

export async function loadCatalog(language: string): Promise<Catalog | undefined> {
  return isInterfaceLanguage(language) ? languages[language].load() : undefined;
}
