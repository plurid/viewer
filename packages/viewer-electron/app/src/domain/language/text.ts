/**
 * The interface's text in the person's language. The code holds the English, which is also the key:
 * a text the catalog lacks shows in English, never as a key or a blank.
 */

/** How a counted text reads: "1 fișier", "2 fișiere", "20 de fișiere". */
export type CountedText = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };
export interface Catalog {
  /** The language's BCP 47 tag, which also groups its numbers. */
  language: string;
  texts: Readonly<Record<string, string>>;
  /** By the English for one: `{count} file`. */
  counted: Readonly<Record<string, CountedText>>;
}
export type TextValues = Readonly<Record<string, string | number>>;

interface Language {
  catalog: Catalog;
  rules: Intl.PluralRules;
  numbers: Intl.NumberFormat;
}
const languageOf = (catalog: Catalog): Language => ({
  catalog,
  rules: new Intl.PluralRules(catalog.language),
  numbers: new Intl.NumberFormat(catalog.language),
});
const english = languageOf({ language: 'en-US', texts: {}, counted: {} });
let current = english;

/** Sets the language of every text asked for from now on; without a catalog, English. */
export function setCatalog(catalog?: Catalog): void {
  current = catalog ? languageOf(catalog) : english;
}
export const currentLanguage = (): string => current.catalog.language;
export const isEnglish = (): boolean => current === english;

/** What `work` returns with English in place: for a name that a typed line or an agent uses. */
export function inEnglish<T>(work: () => T): T {
  const language = current;
  current = english;
  try {
    return work();
  } finally {
    current = language;
  }
}

// One pass, so a file named "{count}" stays as it is.
const fill = (text: string, values: TextValues): string =>
  text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    if (!Object.hasOwn(values, name)) return whole;
    const value = values[name]!;
    return typeof value === 'number' ? current.numbers.format(value) : value;
  });

const own = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/** A text, with `{name}` replaced by its value: `text('Open {name}', { name })`. */
export function text(source: string, values?: TextValues): string {
  const translated = own(current.catalog.texts, source) ?? source;
  return values ? fill(translated, values) : translated;
}

/** A text with a count in it: `countedText(3, '{count} file', '{count} files')`. */
export function countedText(
  count: number,
  one: string,
  many: string,
  values: TextValues = {},
): string {
  const forms = own(current.catalog.counted, one);
  const translated = forms
    ? (forms[current.rules.select(count)] ?? forms.other)
    : count === 1
      ? one
      : many;
  return fill(translated, { ...values, count });
}

const names = (value: string): string =>
  [...new Set([...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!))].sort().join(' ');

/** What is wrong with a catalog: a translation that is empty, or that lost or gained a value. */
export function catalogProblems(catalog: Catalog): string[] {
  const problems: string[] = [];
  const check = (source: string, translated: string) => {
    if (!translated.trim()) problems.push(`“${source}” has an empty translation.`);
    else if (names(source) !== names(translated))
      problems.push(`“${source}” and “${translated}” name different values.`);
  };
  for (const [source, translated] of Object.entries(catalog.texts)) check(source, translated);
  const needed = new Intl.PluralRules(catalog.language).resolvedOptions().pluralCategories;
  for (const [source, forms] of Object.entries(catalog.counted))
    for (const category of needed) {
      const translated = forms[category];
      if (translated === undefined) problems.push(`“${source}” lacks its “${category}” form.`);
      else check(source, translated);
    }
  return problems;
}
