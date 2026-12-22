import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { interfaceLanguages, loadCatalog } from '@/domain/language/languages';
import { catalogProblems } from '@/domain/language/text';
import { catalogGaps } from '@tools/language/gaps';
import { sameInEveryLanguage } from '@tools/language/same';
import { interfaceTexts } from '@tools/language/texts';

const english = interfaceTexts(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const translated = interfaceLanguages.filter((language) => language !== 'en');

// `pnpm language` prints the same lists.
describe.each(translated)('the interface in %s', (language) => {
  it('has every text of the code, and none the code no longer has', async () => {
    const catalog = (await loadCatalog(language))!;
    expect(catalogGaps(catalog, english)).toEqual({ missing: [], unused: [] });
    expect(catalogProblems(catalog)).toEqual([]);
  });
});

it('Romanian is written with its own letters and quotation marks', async () => {
  const catalog = (await loadCatalog('ro'))!;
  const lines = [
    ...Object.values(catalog.texts),
    ...Object.values(catalog.counted).flatMap((forms) => Object.values(forms)),
  ];
  // Cedillas are the wrong letters, “…” is English quoting, and no text has a long dash.
  expect(lines.filter((line) => /[şţŞŢ“\u2014]/.test(line))).toEqual([]);
});

it('a text that is the same everywhere is still in the code', () => {
  expect([...sameInEveryLanguage].filter((text) => !english.texts.has(text))).toEqual([]);
});

it('finds no control by its English label, which another language changes', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const found = globSync('src/renderer/**/*.{ts,tsx,css}', { cwd: root }).filter((file) =>
    /\[(?:aria-label|title|placeholder)[*^$]?=\\?["'][A-Z]/.test(
      readFileSync(path.join(root, file), 'utf8'),
    ),
  );
  expect(found).toEqual([]);
});
