import { afterEach, describe, expect, it } from 'vitest';
import type { Catalog } from '@/domain/language/text';
import {
  catalogProblems,
  countedText,
  currentLanguage,
  inEnglish,
  text,
  setCatalog,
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
    expect(text('Open {name}', { name: 'notes.txt' })).toBe('Open notes.txt');
    expect([0, 1, 1200].map(files)).toEqual(['0 files', '1 file', '1,200 files']);
  });

  it('follows the catalog, and stays English where it has nothing', () => {
    setCatalog(romanian);
    expect(text('Cancel')).toBe('Renunță');
    expect(text('Open {name}', { name: 'notes.txt' })).toBe('Deschide notes.txt');
    expect(text('Not translated')).toBe('Not translated');
    expect(text('constructor')).toBe('constructor');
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

  it('leaves a file’s own name alone, whatever it holds', () => {
    expect(text('Open {name}', { name: '{name} $& {count}' })).toBe('Open {name} $& {count}');
  });

  it('gives the English of one text, and the language back after it, even when it fails', () => {
    setCatalog(romanian);
    expect(inEnglish(() => text('Cancel'))).toBe('Cancel');
    expect(() =>
      inEnglish(() => {
        throw new Error('no label');
      }),
    ).toThrow('no label');
    expect(text('Cancel')).toBe('Renunță');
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
