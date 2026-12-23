/** A language read from right to left: arrow keys and dragged edges follow the line of reading. */
import { globSync, readFileSync } from 'node:fs';
import { afterEach, expect, it } from 'vitest';
import { setCatalog } from '@/domain/language/text';
import { alongReading, readingKey, readsRightToLeft } from '@/renderer/ui/reading-direction';

const speak = (language: string) => setCatalog({ language, texts: {}, counted: {} });
afterEach(() => setCatalog());

it('turns the arrows and the drags round in Arabic', () => {
  speak('ar');
  expect(readsRightToLeft()).toBe(true);
  expect(alongReading(12)).toBe(-12);
  expect(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'Home'].map(readingKey)).toEqual([
    'ArrowRight',
    'ArrowLeft',
    'ArrowUp',
    'Home',
  ]);
});

it('leaves them as they are in every other language', () => {
  speak('ro');
  expect(readsRightToLeft()).toBe(false);
  expect(alongReading(12)).toBe(12);
  expect(readingKey('ArrowLeft')).toBe('ArrowLeft');
});

it('names only classes the interface has', () => {
  const styles = readFileSync('src/renderer/styles/right-to-left.css', 'utf8');
  const code = globSync('src/renderer/**/*.tsx')
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');
  const engines = new Set(['cm-editor', 'xterm']);
  const named = [...styles.replace(/\/\*[^]*?\*\//g, '').matchAll(/\.([a-z][\w-]*)/g)].map(
    (match) => match[1]!,
  );
  expect(named.filter((name) => !engines.has(name) && !code.includes(name))).toEqual([]);
});
