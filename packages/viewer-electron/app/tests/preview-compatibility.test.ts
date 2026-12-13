import { expect, it } from 'vitest';
import type { FileEntry } from '../src/domain/contracts';
import { compatibilityReport } from '../src/domain/previews/compatibility';

function entry(name: string, fields: Partial<FileEntry> = {}): FileEntry {
  return {
    name,
    path: '/Files/' + name,
    extension: name.split('.').at(-1)!.toLowerCase(),
    identity: 'file',
    size: 9000,
    modified: 0,
    created: 0,
    parent: '/Files',
    mime: 'application/octet-stream',
    hidden: false,
    kind: 'file',
    directory: false,
    ...fields,
  };
}

it('separates saved images, source, partial readers and unknowns from in-plane reader candidates', () => {
  const files = [
    entry('Brief.pdf'),
    entry('Budget.pages', { kind: 'directory', directory: true }),
    entry('Portrait.psd'),
    entry('Styles.css'),
    entry('Unknown.zzz'),
    entry('Shortcut', { kind: 'symlink' }),
    entry('Budget.xlsx', { error: 'Access denied' }),
    entry('Spare', { kind: 'directory', directory: true }),
  ];
  const result = compatibilityReport([...files, files[0]!]);
  expect(result.total).toBe(6);
  expect(result.rows.map((row) => [row.file.name, row.level])).toEqual([
    ['Brief.pdf', 'reader'],
    ['Budget.pages', 'picture'],
    ['Portrait.psd', 'limited'],
    ['Styles.css', 'source'],
    ['Unknown.zzz', 'unknown'],
    ['Budget.xlsx', 'unavailable'],
  ]);
  expect(result.counts).toEqual({
    reader: 1,
    picture: 1,
    limited: 1,
    source: 1,
    unknown: 1,
    unavailable: 1,
  });
  expect(result.rows[2]?.detail).toContain('composite');
  expect(result.skipped).toBe(2);
  expect(result.summary).not.toContain('Budget');
  expect(result.summary).not.toContain('%');
});
