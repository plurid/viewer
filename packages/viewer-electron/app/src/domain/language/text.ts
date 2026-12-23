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
export type TextValues = Readonly<Record<string, string | number | undefined>>;

interface Language {
  catalog: Catalog;
  rules: Intl.PluralRules;
  numbers: Intl.NumberFormat;
  patterns?: Pattern[];
  /** Finished messages already translated. */
  messages?: Map<string, string>;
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

/** A name as it stands inside a sentence: "Dark pages" reads "Remove dark pages". German keeps the
 * capitals of its nouns. */
export const inSentence = (name: string): string =>
  currentLanguage() === 'de' ? name : name.toLocaleLowerCase(currentLanguage());

/** A size or a price in Latin units, "57.8 KB" or "640 × 480": in Arabic it is held in its own
 * left-to-right run, or its number and unit would change places. */
export const measured = (text: string): string =>
  currentLanguage() === 'ar' ? `\u2066${text}\u2069` : text;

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
    return String(values[name]);
  });

const own = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/** A text, with `{name}` replaced by its value: `tr('Open {name}', { name })`. */
export function tr(source: string, values?: TextValues): string {
  const translated = own(current.catalog.texts, source) ?? source;
  return values ? fill(translated, values) : translated;
}

interface Pattern {
  expression: RegExp;
  names: string[];
  translated: string;
}
const literal = (part: string) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The catalog's texts with values in them, the longest first: the most exact one wins. */
/** Titles of one word and a value. Others that short are no pattern: a file’s name could match. */
const planTitles = new Set(['Undo {title}', 'Restore {title}', 'Export {name}']);
/** Values that are interface texts themselves: an action’s title, “moved to the Trash”, “4 folders”. */
const textValues = new Set([
  'title',
  'action',
  'amount',
  'amount2',
  'folders',
  'images',
  'level',
  'source',
]);

function patternsOf(catalog: Catalog): Pattern[] {
  return Object.entries(catalog.texts)
    .filter(
      ([source]) =>
        planTitles.has(source) || (/\{\w+\}/.test(source) && /[A-Za-z]{3,} [A-Za-z]/.test(source)),
    )
    .sort(([one], [other]) => other.length - one.length)
    .map(([source, translated]) => {
      const parts = source.split(/\{(\w+)\}/);
      return {
        expression: new RegExp(
          '^' + parts.map((part, at) => (at % 2 ? '([^]+?)' : literal(part))).join('') + '$',
        ),
        names: parts.filter((_, at) => at % 2),
        translated,
      };
    });
}

/** A value that is a sentence itself is the reason inside a message; a name is left alone, but
 * for the quotes around it. */
function reason(value: string): string {
  const quoted = /^“([^“”]+)”$/.exec(value)?.[1];
  if (quoted) return tr('“{name}”', { name: quoted });
  return / .*\.$/s.test(value) ? translatedMessage(value) : value;
}

/**
 * A finished English message, translated where it is shown. Errors stay English everywhere else:
 * in the code that recognizes them, in logs and in what an agent reads.
 */
export function trMessage<Message extends string | null | undefined>(
  message: Message,
): Message extends string ? string : Message;
export function trMessage(message: string | null | undefined): string | null | undefined {
  if (!message || isEnglish()) return message;
  // A list of rows asks for the same few messages again and again.
  const seen = (current.messages ??= new Map());
  let shown = seen.get(message);
  if (shown === undefined) {
    if (seen.size >= 1000) seen.clear();
    shown = translatedMessage(message);
    seen.set(message, shown);
  }
  return shown;
}
function translatedMessage(message: string): string {
  const whole = own(current.catalog.texts, message);
  if (whole !== undefined) return whole;
  for (const { expression, names, translated } of (current.patterns ??= patternsOf(
    current.catalog,
  ))) {
    const found = expression.exec(message);
    if (found)
      return fill(
        translated,
        Object.fromEntries(
          names.map((name, at) => {
            const value = found[at + 1]!;
            return [name, textValues.has(name) ? translatedMessage(value) : reason(value)];
          }),
        ),
      );
  }
  return countedMessage(message) ?? message;
}
/** A finished English count, “4 rows”, from a reader that works where no language is set. */
function countedMessage(message: string): string | undefined {
  const found = /^(\d[\d,]*) ([a-z][a-z ]*)$/.exec(message);
  if (!found) return undefined;
  const [, digits, noun] = found as unknown as [string, string, string];
  const singular = [noun, noun.replace(/s$/, ''), noun.replace(/ies$/, 'y')]
    .map((one) => '{count} ' + one)
    .find((one) => own(current.catalog.counted, one));
  return singular && countedText(Number(digits.replaceAll(',', '')), singular, singular);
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
  return fill(translated, { ...values, count: current.numbers.format(count) });
}

const names = (value: string, optional?: string): string =>
  [...new Set([...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!))]
    .filter((name) => name !== optional)
    .sort()
    .join(' ');

/** What is wrong with a catalog: a translation that is empty, or that lost or gained a value. */
export function catalogProblems(catalog: Catalog): string[] {
  const problems: string[] = [];
  // One form may leave its count out: "Its terminal stops." and "Its 3 terminals stop."
  const check = (source: string, translated: string, optional?: string) => {
    if (!translated.trim()) problems.push(`“${source}” has an empty translation.`);
    else if (names(source, optional) !== names(translated, optional))
      problems.push(`“${source}” and “${translated}” name different values.`);
  };
  for (const [source, translated] of Object.entries(catalog.texts)) check(source, translated);
  const needed = new Intl.PluralRules(catalog.language).resolvedOptions().pluralCategories;
  for (const [source, forms] of Object.entries(catalog.counted))
    for (const category of needed) {
      const translated = forms[category];
      if (translated === undefined) problems.push(`“${source}” lacks its “${category}” form.`);
      else check(source, translated, 'count');
    }
  return problems;
}
