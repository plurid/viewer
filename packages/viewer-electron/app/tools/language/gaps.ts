import type { Catalog } from '@/domain/language/text';
import { textShape, type InterfaceTexts } from './texts';
import { sameInEveryLanguage } from './same';

export interface CatalogGaps {
  missing: string[];
  unused: string[];
}

/** What separates a catalog from the code's English. */
export function catalogGaps(catalog: Catalog, english: InterfaceTexts): CatalogGaps {
  const written = new Set([...english.written].map(textShape));
  const gaps = (needed: Set<string>, given: object): CatalogGaps => ({
    missing: [...needed].filter(
      (text) => !Object.hasOwn(given, text) && !sameInEveryLanguage.has(text),
    ),
    unused: Object.keys(given).filter((text) => !needed.has(text) && !written.has(textShape(text))),
  });
  const texts = gaps(english.texts, catalog.texts);
  const counted = gaps(english.counted, catalog.counted);
  return {
    missing: [...texts.missing, ...counted.missing],
    unused: [...texts.unused, ...counted.unused],
  };
}
