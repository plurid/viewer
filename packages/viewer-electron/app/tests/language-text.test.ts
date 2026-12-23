import { afterEach, describe, expect, it } from 'vitest';
import type { Catalog } from '@/domain/language/text';
import {
  catalogProblems,
  countedText,
  currentLanguage,
  inEnglish,
  inSentence,
  measured,
  setCatalog,
  tr,
  trMessage,
} from '@/domain/language/text';

const romanian: Catalog = {
  language: 'ro',
  texts: { Cancel: 'Renunță', 'Open {name}': 'Deschide {name}' },
  counted: {
    '{count} file': {
      one: '{count} fișier',
      few: '{count} fișiere',
      other: '{count} de fișiere',
    },
  },
};
const files = (count: number) => countedText(count, '{count} file', '{count} files');
afterEach(() => setCatalog());

describe('the interface’s text', () => {
  it('is the English of the code without a catalog', () => {
    expect(currentLanguage()).toBe('en-US');
    expect(tr('Open {name}', { name: 'notes.txt' })).toBe('Open notes.txt');
    expect([0, 1, 1200].map(files)).toEqual(['0 files', '1 file', '1,200 files']);
  });

  it('follows the catalog, and stays English where it has nothing', () => {
    setCatalog(romanian);
    expect(tr('Cancel')).toBe('Renunță');
    expect(tr('Open {name}', { name: 'notes.txt' })).toBe('Deschide notes.txt');
    expect(tr('{width} px', { width: 2400 })).toBe('2400 px');
    expect(tr('Not translated')).toBe('Not translated');
    expect(tr('constructor')).toBe('constructor');
  });

  it('counts as Romanian does', () => {
    setCatalog(romanian);
    expect([0, 1, 2, 19, 20, 101, 1200].map(files)).toEqual([
      '0 fișiere',
      '1 fișier',
      '2 fișiere',
      '19 fișiere',
      '20 de fișiere',
      '101 fișiere',
      '1.200 de fișiere',
    ]);
  });

  it('lowers a name inside a sentence, except where nouns keep their capitals', () => {
    expect(inSentence('Dark Pages')).toBe('dark pages');
    setCatalog({ language: 'de', texts: {}, counted: {} });
    expect(inSentence('Dunkle Seiten')).toBe('Dunkle Seiten');
  });

  it('holds a size from left to right in Arabic only', () => {
    expect(measured('57.8 KB')).toBe('57.8 KB');
    setCatalog({ language: 'ar', texts: {}, counted: {} });
    expect(measured('57.8 KB')).toBe('\u206657.8 KB\u2069');
  });

  it('leaves a file’s own name alone, whatever it holds', () => {
    expect(tr('Open {name}', { name: '{name} $& {count}' })).toBe('Open {name} $& {count}');
  });

  it('translates a finished message where it is shown, with the names in it', () => {
    const message = 'Could not read “a.txt”: The file is locked.';
    expect(trMessage(message)).toBe(message);
    setCatalog({
      ...romanian,
      texts: {
        'The file is locked.': 'Fișierul este blocat.',
        'Could not read “{name}”.': 'Nu s-a putut citi „{name}”.',
        'Could not read “{name}”: {reason}': 'Nu s-a putut citi „{name}”: {reason}',
      },
    });
    expect(trMessage('The file is locked.')).toBe('Fișierul este blocat.');
    expect(trMessage('Could not read “a (1).txt”.')).toBe('Nu s-a putut citi „a (1).txt”.');
    expect(trMessage(message)).toBe('Nu s-a putut citi „a.txt”: Fișierul este blocat.');
    expect(trMessage('Something else')).toBe('Something else');
  });

  it('gives the English of one text, and the language back after it, even when it fails', () => {
    setCatalog(romanian);
    expect(inEnglish(() => tr('Cancel'))).toBe('Cancel');
    expect(() =>
      inEnglish(() => {
        throw new Error('no label');
      }),
    ).toThrow('no label');
    expect(tr('Cancel')).toBe('Renunță');
  });

  it('finds translations that are empty, lack a form or lost a value', () => {
    expect(catalogProblems(romanian)).toEqual([]);
    expect(
      catalogProblems({
        language: 'ro',
        texts: { Save: ' ', 'Open {name}': 'Deschide {nume}' },
        counted: { '{count} file': { one: '{count} fișier', other: '{count} de fișiere' } },
      }),
    ).toHaveLength(3);
  });
});
