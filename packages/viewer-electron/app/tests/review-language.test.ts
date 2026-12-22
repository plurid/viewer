import { afterEach, beforeEach, expect, it } from 'vitest';
import { exists } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { leftInEnglish } from '@tools/review/left-in-english';
import {
  inPageLanguage,
  setPageLanguage,
  shownName,
  shownParts,
} from '@tools/review/page-language';

beforeEach(() =>
  setPageLanguage({
    language: 'ro',
    texts: {
      Commands: 'Comenzi',
      'File preview': 'Previzualizarea fișierului',
      'Move to Trash…': 'Mută în Coș…',
      Models: 'Modele',
      'PDF Tools': 'Instrumente PDF',
      'Close {name}': 'Închide {name}',
      'Copy to {name}': 'Copiază în {name}',
      'Index size limit': 'Limita indexului',
      megabytes: 'megaocteți',
      Ambiguous: 'Ambiguă',
      '{encrypted} of {count} are encrypted. Extract Here asks for the password.':
        '{encrypted} din {count} sunt criptate. Extrage aici cere parola.',
      '{label} in {name}': '{label} în {name}',
    },
    counted: {},
  }),
);
afterEach(() => setPageLanguage());

it('names a control as the page shows it', () => {
  expect(shownName('Commands (⌘K)')).toBe('Comenzi (⌘K)');
  expect(shownName('file preview')).toBe('Previzualizarea fișierului');
  expect(shownName('Move to Trash')).toBe('Mută în Coș');
  expect(shownName('Models…')).toBe('Modele…');
  // a part of a sentence, which starts with a space
  expect(shownName(' in all')).toBe(' in all');
  expect(shownName('Copy to Models')).toBe('Copiază în Modele');
  expect(shownName('pdf tools')).toBe('Instrumente PDF');
  expect(shownName('Close Field work')).toBe('Închide Field work');
  expect(shownName('Close Models')).toBe('Închide Modele');
  expect(shownName('copy to')).toBe('Copiază în ');
  expect(shownName('Index size limit in megabytes')).toBe('Limita indexului în megaocteți');
  expect(shownName('notes.txt')).toBe('notes.txt');
});

it('translates selectors and whole-text arguments, and leaves the rest of a page call', () => {
  expect(inPageLanguage(exists('[aria-label="File preview" i] img'))).toContain(
    String.raw`:is([aria-label=\"Previzualizarea fișierului\" i],[aria-label=\"File preview\" i]) img`,
  );
  const press = (target: { label: string }, file: string) =>
    document.querySelector('[title="Commands"]') && target.label + file;
  const call = inPageLanguage(pageCall(press, { label: 'Models' }, 'Models.txt'));
  expect(call).toContain('{"label":"Modele"},"Models.txt"');
  expect(call).toMatch(/:is\(\[title=\\?"Comenzi\\?"\],/);
});

it('changes nothing in an English run', () => {
  setPageLanguage();
  const call = exists('[aria-label="Commands (⌘K)"]');
  expect(inPageLanguage(call)).toBe(call);
});

it('lists what a page still shows in English', () => {
  const catalog = {
    language: 'ro',
    texts: { Trash: 'Coș', 'Read {name}': 'Citește {name}', Terminal: 'Terminal' },
    counted: { '{count} file': { one: '{count} fișier', other: '{count} de fișiere' } },
  };
  expect(
    leftInEnglish(['Trash', 'Coș', 'Terminal', '3 fișiere', '1 file', 'Read Plan.md'], catalog),
  ).toEqual(['Trash', '1 file', 'Read Plan.md']);
});

it('knows a name with its count, and the start of a sentence with values in it', () => {
  expect(shownName('Ambiguous 1')).toBe('Ambiguă 1');
  expect(shownParts('2 of 6 files are encrypted')).toEqual([
    'sunt criptate. Extrage aici cere parola.',
  ]);
});
