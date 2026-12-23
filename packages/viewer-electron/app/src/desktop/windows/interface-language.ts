import { interfaceLanguage, loadCatalog } from '@/domain/language/languages';
import type { LanguageChoice } from '@/domain/language/languages';
import { setCatalog } from '@/domain/language/text';

/**
 * Once, before the first window: windows and menus keep the language Viewer started with. English
 * is the code's own, so a language file that cannot be read never stops the start.
 */
export async function chooseInterfaceLanguage(
  choice: LanguageChoice,
  systemLanguages: readonly string[],
  failed: (error: unknown, language: string) => void,
): Promise<void> {
  const language = interfaceLanguage(choice, systemLanguages);
  try {
    setCatalog(await loadCatalog(language));
  } catch (error) {
    setCatalog(undefined);
    failed(error, language);
  }
}
