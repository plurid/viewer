import { expect, it } from 'vitest';
import { indexedCoverage } from '@/domain/search/coverage';
import type { IndexedResult, IndexStatus } from '@/domain/services';

function result(roots: IndexStatus['roots'], extra: Partial<IndexedResult> = {}): IndexedResult {
  return {
    entries: [],
    more: false,
    indexed: true,
    status: { roots, running: roots.some((root) => root.status === 'indexing'), count: 4 },
    ...extra,
  };
}
const none = { contentRoots: [] };
const ready = { path: '/Books', status: 'ready', count: 4, errors: 0 } as const;

it('explains how to restore coverage only for a search affected by a size limit', () => {
  const results = result([ready, { ...ready, path: '/Films', status: 'limited' }]);
  expect(indexedCoverage(results, { root: '/Books' }, none).state).toBe('complete');
  expect(indexedCoverage(results, {}, none)).toMatchObject({
    state: 'partial',
    reasons: [expect.stringContaining('Settings → Search')],
  });
});

it('does not confuse pagination or unrelated indexing with incomplete coverage', () => {
  const coverage = indexedCoverage(
    result([ready, { ...ready, path: '/Pictures', status: 'indexing' }], { more: true }),
    { root: '/Books' },
    none,
  );
  expect(coverage.state).toBe('complete');
  expect(coverage.roots).toEqual([ready]);
});
it.each(['indexing', 'paused', 'offline'] as const)('reports %s as partial', (status) => {
  expect(indexedCoverage(result([{ ...ready, status }]), { root: '/Books' }, none).state).toBe(
    'partial',
  );
});
it('distinguishes a candidate limit from additional result pages', () => {
  const coverage = indexedCoverage(
    result([ready], { scanLimited: true }),
    { root: '/Books' },
    none,
  );
  expect(coverage.state).toBe('partial');
  expect(coverage.reasons.join(' ')).toContain('20,000');
});
it('identifies unsupported text coverage and grants narrower than the requested folder', () => {
  const coverage = indexedCoverage(
    result([ready]),
    { root: '/Books', content: true },
    {
      contentRoots: ['/Books/Some'],
    },
  );
  expect(coverage.reasons.join(' ')).toContain('not enabled for every location');
  expect(coverage.reasons.join(' ')).toContain('not text in scans and photos');
  expect(
    indexedCoverage(
      result([ready]),
      { root: '/Books/Some', content: true },
      { contentRoots: ['/Books'] },
    ).reasons,
  ).toHaveLength(1);
});
it('reports missing locations and read errors, with path boundaries', () => {
  expect(indexedCoverage(result([ready]), { root: '/Bookshelf' }, none).state).toBe('unavailable');
  expect(indexedCoverage(result([{ ...ready, errors: 1 }]), {}, none).state).toBe('partial');
});
it('says how many scans and photos are still to be read, where they are read', () => {
  const reading = (state: 'reading' | 'paused', waiting: number) => {
    const found = result([ready]);
    found.status.scans = { state, read: 3, waiting };
    return indexedCoverage(
      found,
      { root: '/Books', content: true },
      { contentRoots: ['/Books'], scanRoots: ['/Books'] },
    ).reasons.join(' ');
  };
  expect(reading('reading', 1200)).toContain('1,200 scans and photos still to be read.');
  expect(reading('paused', 1)).toContain('1 scan or photo still to be read; reading is paused.');
  expect(reading('reading', 0)).not.toMatch(/still to be read|scans and photos/);
});
