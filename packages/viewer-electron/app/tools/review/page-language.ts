/**
 * Scenes name controls in English. In a run with `--language`, this puts the names the page shows
 * in their place: in the selectors of a page expression, and in a string argument that is one
 * whole interface text.
 */
import type { PageExpression } from '@tests/native/runtime/page-function';
import { isEnglish, setCatalog, tr, trMessage, type Catalog } from '@/domain/language/text';

// The catalog by its English in lower case, since a scene may write a name in any letter case.
let names = new Map<string, string>();
let exact = new Map<string, string>();
/** Texts that are words and one value: “Close {name}”, by the words in lower case. */
let openNames = new Map<string, string>();
let texts: [string, string][] = [];
/** Texts of a few words around one or two values, the most words first. */
let labels: { expression: RegExp; shown: string; fields: string[] }[] = [];

/** Names of samples that are, or read like, interface texts: servers and custom commands. */
const sampleNames = new Set([
  'Archive',
  'Build box',
  'Refresh Files',
  'Refresh and Select',
  'Rename Field Notes',
  'Open Login Shell',
]);

/** Sets the language of the page, for the names scenes give in English. */
export function setPageLanguage(catalog?: Catalog): void {
  setCatalog(catalog);
  texts = [
    ...Object.entries(catalog?.texts ?? {}),
    ...Object.entries(catalog?.counted ?? {}).map(([english, forms]): [string, string] => [
      english,
      forms.other,
    ]),
  ];
  const counts = new Set(Object.keys(catalog?.counted ?? {}));
  exact = new Map(texts);
  names = new Map(texts.map(([english, shown]) => [english.toLowerCase(), shown]));
  labels = texts
    .filter(
      ([english]) =>
        /^[^.:]{0,60}$/.test(english) &&
        /\{\w+\}/.test(english) &&
        // “View{query}” is a word told apart from “View”, not the start of a name
        !/^\w+\{\w+\}$/.test(english),
    )
    .map(([english, shown]) => {
      const parts = english.split(/\{(\w+)\}/);
      const words = parts.filter((_, at) => at % 2 === 0);
      return {
        words: words.join('').trim(),
        fields: parts.filter((_, at) => at % 2),
        shown,
        expression: new RegExp(
          '^' +
            words
              .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
              .join(counts.has(english) ? '([\\d.,]+)' : '(.+?)') +
            '$',
        ),
      };
    })
    .filter(({ words }) => /[A-Za-z]{3}/.test(words))
    .sort((one, other) => other.words.length - one.words.length);
  openNames = new Map(
    texts.flatMap(([english, shown]) => {
      const words = /^([^{}]*[^\w{}])\{\w+\}$/.exec(english)?.[1];
      return words && /^[^{}]+\{\w+\}$/.test(shown)
        ? [[words.toLowerCase(), shown.replace(/\{\w+\}$/, '')]]
        : [];
    }),
  );
}

/** A name as the page shows it; a selector may give it in another letter case, or in part. */
export function shownName(name: string): string {
  if (sampleNames.has(name)) return name;
  const lower = name.toLowerCase();
  const whole = exact.get(name) ?? names.get(lower);
  if (whole !== undefined) return whole;
  const command = names.get(lower + '…');
  if (command !== undefined) return command.replace(/\s*…$/, '');
  const opening = lower.endsWith('…') ? names.get(lower.slice(0, -1)) : undefined;
  if (opening !== undefined) return opening + '…';
  const [filled] = filledNames(name);
  if (filled !== undefined) return filled;
  const message = trMessage(name);
  if (message !== name) return message;
  // “Commands (⌘K)” is a text and its keys.
  const [, text, keys] = /^(.+?)( \([^)]*\))$/.exec(name) ?? [];
  if (text && keys) return shownName(text) + keys;
  // “Ambiguous 1” is a text and its count.
  const [, counted, count] = /^(.+?)( \d+)$/.exec(name) ?? [];
  if (counted && count) return shownName(counted) + count;
  // “Index size limit in megabytes” is a setting and its unit.
  const [, label, unit] = /^(.+) in (\w+)$/.exec(name) ?? [];
  if (label && unit && names.has(unit))
    return tr('{label} in {name}', { label: shownName(label), name: shownName(unit) });
  // “Close Field work”; “Rename ” alone is the start of such a name.
  for (let end = lower.length; end > 1; end = lower.lastIndexOf(' ', end - 2) + 1) {
    const words = openNames.get(lower.slice(0, end)) ?? openNames.get(lower.slice(0, end) + ' ');
    if (words !== undefined) return words + (name.slice(end) && shownName(name.slice(end)));
  }
  return name;
}

function shownValue(value: string): string {
  if (sampleNames.has(value)) return value;
  const quoted = /^“(.+)”$/.exec(value)?.[1];
  return quoted
    ? tr('“{name}”', { name: shownValue(quoted) })
    : (names.get(value.toLowerCase()) ?? value);
}

/** “Add Blue Tag” from “Add {name} Tag”: its value may be an interface text itself. Two texts
 * can have the same English words, “Search {folder}” and “Search {searchLabel}”. */
const filledNames = (name: string): string[] =>
  labels.flatMap(({ expression, shown, fields }) => {
    const found = expression.exec(name);
    return found
      ? [
          fields.reduce(
            (text, field, at) => text.replace(`{${field}}`, () => shownValue(found[at + 1]!)),
            shown,
          ),
        ]
      : [];
  });

/** Whether `part` has the words one sentence of `english` keeps between its values. */
const holdsWords = (part: string, english: string): boolean =>
  /\{\w+\}/.test(english) &&
  english
    .split(/\{\w+\}|\.(?: |$)/)
    .some((words) => words.trim().length > 6 && part.includes(words.trim()));

const longestWords = (shown: string): string =>
  shown
    .split(/\{\w+\}/)
    .map((words) => words.trim())
    .sort((one, other) => other.length - one.length)[0]!;

/**
 * What the page may show for `part`: the longest words, between their values, of each text that
 * holds it, and of the text it is an example of. A value can take another form in a sentence.
 */
export function shownParts(part: string): string[] {
  if (isEnglish()) return [];
  return [
    ...labels.filter(({ expression }) => expression.test(part)).map(({ shown }) => shown),
    ...(names.has(part.toLowerCase()) ? [] : texts)
      .filter(
        ([english]) =>
          english.includes(part) ||
          // “2 of 6 files are encrypted” begins one with values in it
          holdsWords(part, english),
      )
      .map(([, shown]) => shown),
  ]
    .map(longestWords)
    .filter((words) => words.length > 3);
}

const attribute = /\[(aria-label|placeholder|title|alt)([*^$~|]?=)(\\?["'])(.*?)\3( i)?\]/g;
// The arguments end the expression, as `pageCall` and `visibilityCall` write them.
const argumentsOf = /^([\s\S]*[(,] ?\.\.\.)(\[[\s\S]*\])(\);\s*\}\)\(\))$/;

const translated = (value: unknown): unknown => {
  if (typeof value === 'string')
    return /^\p{Lu}/u.test(value) ? shownName(value) : trMessage(value);
  if (Array.isArray(value)) return value.map(translated);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, translated(item)]));
  return value;
};

export function inPageLanguage<R>(expression: PageExpression<R>): PageExpression<R> {
  if (isEnglish()) return expression;
  const selected = expression.replace(
    attribute,
    (_, name: string, match: string, quote: string, value: string, anyCase = '') => {
      // “View as grid” is a command, and a title with a value in it; a name from a file, such as a
      // form's field, stays as it is
      const labels = [...new Set([shownName(value), ...filledNames(value), value])].map(
        (label) => `[${name}${match}${quote}${label}${quote}${anyCase}]`,
      );
      return labels.length === 1 ? labels[0]! : `:is(${labels.join(',')})`;
    },
  );
  const call = argumentsOf.exec(selected);
  if (!call) return selected as PageExpression<R>;
  return (call[1]! +
    JSON.stringify(translated(JSON.parse(call[2]!))) +
    call[3]!) as PageExpression<R>;
}
