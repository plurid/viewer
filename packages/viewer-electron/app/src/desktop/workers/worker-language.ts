import { loadCatalog } from '@/domain/language/languages';
import { currentLanguage, isEnglish, setCatalog } from '@/domain/language/text';

/** The argument that tells a worker which language the interface has. */
const languageArgument = '--viewer-language=';

/** The arguments a worker is launched with, so that the texts it makes are in the interface's
 * language. English is in the code already. */
export function languageArguments(): string[] {
  return isEnglish() ? [] : [languageArgument + currentLanguage()];
}

/** Loads the language this worker was launched with. Only a worker whose texts a person reads
 * needs it: names and sentences that are saved or searched stay in English. */
export async function loadWorkerLanguage(): Promise<void> {
  const language = process.argv
    .find((argument) => argument.startsWith(languageArgument))
    ?.slice(languageArgument.length);
  if (language) setCatalog(await loadCatalog(language));
}
