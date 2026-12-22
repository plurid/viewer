import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { pluridCameraSource } from '@tools/plurid-camera';
import type { createSelector, createSelectorCreator, lruMemoize } from 'reselect';

/** The installed code from `from` up to `to`, with the end of the function `to` closes. */
function part(code: string, from: string, to: string): string {
  const start = code.indexOf(from);
  const end = code.indexOf(to, start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return code.slice(start, end) + (to.startsWith('\n}') ? '\n};\n' : '\n');
}

for (const extension of ['.js', '.mjs'] as const)
  it(`bounds the installed ${extension} camera selector across 20,000 positions`, async () => {
    const published = await pluridCameraSource(extension);
    const start = published.search(/var getTransform = (?:toolkit\.)?create(?:Shared)?Selector\(/);
    const end = published.indexOf('\nvar getActiveUniverseID', start);
    expect(end).toBeGreaterThan(start);
    const toolkit = createRequire(import.meta.url)('@reduxjs/toolkit') as {
      createSelector: typeof createSelector;
      createSelectorCreator: typeof createSelectorCreator;
      lruMemoize: typeof lruMemoize;
    };
    // Plurid 0.0.0-45 brings a memo of its own, and the selector is made with it
    const memo = published.includes('var boundedMemoize')
      ? part(published, 'var sameValues = ', '\n};\nvar {') +
        part(published, 'var remember = ', '\nvar createPlaneSelector')
      : '';
    const factory = new Function(
      'toolkit',
      'createSelector',
      'createSelectorCreator',
      'lruMemoize',
      'getRotationX',
      'getRotationY',
      'getTranslationX',
      'getTranslationY',
      'getTranslationZ',
      'getScale',
      memo + published.slice(start, end) + '\nreturn getTransform;',
    );
    const select = factory(
      toolkit,
      toolkit.createSelector,
      toolkit.createSelectorCreator,
      toolkit.lruMemoize,
      ...Array.from({ length: 6 }, (_, index) => (state: number[]) => state[index]),
    ) as ReturnType<typeof createSelector>;
    const first = select([0, 0, 0, 0, 0, 1]);
    expect(select([0, 0, 0, 0, 0, 1])).toBe(first);
    for (let index = 1; index <= 20000; index++) select([index, index, index, index, index, 1]);
    expect(select([0, 0, 0, 0, 0, 1])).not.toBe(first);
    const current = select([3, 4, 5, 6, 7, 2]);
    expect(select([3, 4, 5, 6, 7, 2])).toBe(current);
    expect(current).toEqual({
      rotationX: 3,
      rotationY: 4,
      translationX: 5,
      translationY: 6,
      translationZ: 7,
      scale: 2,
    });
  });
