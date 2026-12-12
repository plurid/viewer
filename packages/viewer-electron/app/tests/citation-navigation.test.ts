import { describe, expect, it, vi } from 'vitest';
import type { FileEntry, Resource } from '../src/domain/contracts';
import { evidenceNavigationSchema, sourceVersion } from '../src/domain/files/inspection';
import { exportRecords } from '../src/domain/previews/bibliography/keys';
import { readBibliography } from '../src/domain/previews/bibliography/read';
import { readManuscript } from '../src/domain/previews/bibliography/manuscript';
import {
  checkCitations,
  citationTarget,
  connections,
  libraryIndex,
  referenceQuery,
  referenceTarget,
} from '../src/domain/previews/bibliography/catalog';
import type { PreviewContext } from '../src/renderer/previews/contracts';
import { scanNearby } from '../src/renderer/previews/nearby';

function file(name: string): FileEntry {
  return {
    name,
    parent: '/paper',
    path: '/paper/' + name,
    extension: name.split('.').at(-1)!,
    size: 800,
    kind: 'file',
    identity: '1:2',
    modified: 1,
    created: 1,
    hidden: false,
    mime: 'text/plain',
    directory: false,
  } as FileEntry;
}
const books = [
  {
    file: file('Atlas.bib'),
    entries: readBibliography(
      '@article{Liu,title={Reading maps},author={Ana Liu},year=2020,crossref={Meeting}}' +
        '@proceedings{Meeting,title={The 2020 Meeting},editor={Ana Liu},year=2020}',
      'bib',
    ).entries,
  },
  {
    file: file('Notes.ris'),
    entries: readBibliography(
      'TY  - JOUR\nID  - Liu\nTI  - Elsewhere\nAU  - Doe\nPY  - 2021\nER  -\nTY  - BOOK\nID  - sky\nTI  - Blue sky\nAU  - Peña\nPY  - 2022\nDO  - 10.1/blue\nER  -\nTY  - BOOK\nTI  - Missing key\nER  -',
      'ris',
    ).entries,
  },
];

describe('local citations', () => {
  it('scans multi-key, starred, annotated and repeated TeX commands with correct locations', () => {
    const source = String.raw`% \cite{a}
\citep*[see][p. 10]{Liu, % note
  Meeting}
\verb|\cite{x}| \begin{verbatim}
\cite{y}\end{verbatim} \parencites{sky}[pp. 2]{Liu}
\% \citet{real} \\cite{fake} \nocite{*}`;
    const parsed = readManuscript(source.replace(/\n/g, '\r\n'), 'tex');
    expect(parsed.citations.map((hit) => [hit.key, hit.line])).toEqual([
      ['Liu', 2],
      ['Meeting', 3],
      ['sky', 5],
      ['Liu', 5],
      ['real', 6],
    ]);
    for (const hit of parsed.citations)
      expect(source.slice(hit.offset, hit.offset + hit.key.length)).toBe(hit.key);
    expect(parsed.includeAll).toBe(true);
    expect(checkCitations(parsed, books).unused).toEqual([]);
  });
  it('skips Markdown code, email addresses, URLs, escapes, comments and front matter', () => {
    const text = [
      '---',
      'author: @editor',
      '---',
      'See [@Liu; -@sky, p. 6]. @Meeting.',
      '\x60@literal\x60 foo@example.org https://example.org/@name \\@escape',
      '<!-- @hidden',
      '@hidden --> @case:2024-2',
      '~~~tex',
      '@ignored',
      '~~~',
      '    @code',
      '@{key.1}',
    ].join('\n');
    const hits = readManuscript(text, 'qmd').citations;
    expect(hits.map((item) => item.key)).toEqual(['Liu', 'sky', 'Meeting', 'case:2024-2', 'key.1']);
    expect(hits[3]?.line).toBe(7);
    expect(citationTarget(file('main.qmd'), hits[3]!).anchor).toMatchObject({
      kind: 'text',
      line: 7,
    });
  });
  it('checks original keys case sensitively and separates ambiguity from missing and unused entries', () => {
    const result = checkCitations(readManuscript('@Liu @sky\n@sky @SKY @missing', 'md'), books);
    expect(result.cited.map((item) => [item.key, item.status, item.hits.length])).toEqual([
      ['Liu', 'Ambiguous', 1],
      ['sky', 'Matched', 2],
      ['SKY', 'Missing', 1],
      ['missing', 'Missing', 1],
    ]);
    expect(result.cited[0]!.candidates.map((row) => row.file.name)).toEqual([
      'Atlas.bib',
      'Notes.ris',
    ]);
    expect(result.unused.map((row) => row.entry.key)).toEqual(['Meeting']);
    expect(result.unkeyed).toBe(1);
    const target = referenceTarget(result.cited[1]!.candidates[0]!);
    expect(evidenceNavigationSchema.parse(target)).toMatchObject({
      path: '/paper/Notes.ris',
      anchor: { kind: 'reference', index: 1, key: 'sky' },
      version: sourceVersion(books[1]!.file),
    });
  });
  it('resolves related keys in their own file first and keeps cross-library links reversible', () => {
    const paper = {
      file: file('Guide.bib'),
      entries: readBibliography(
        '@article{guide,related={Liu,Meeting}}@book{Liu,title={Local}}',
        'bib',
      ).entries,
    };
    const index = libraryIndex([paper, ...books]);
    const links = connections(index, index[0]!);
    expect(links.map(({ row }) => row.entry.key)).toEqual(['Liu', 'Meeting']);
    expect(links[0]!.row.file.name).toBe('Guide.bib');
    expect(connections(index, index[1]!)[0]?.row).toBe(index[0]);
    expect(connections(index, index[2]!).map(({ row }) => row.entry.key)).not.toContain('guide');
    expect(connections(index, index[3]!).map(({ row }) => row.entry.key)).toContain('guide');
  });
  it('keeps every exported record and reserves keys from all the files without changing sources', () => {
    const original = books[0]!.entries[0]!;
    const duplicate = books[1]!.entries[0]!;
    const reserved = { ...original, citationKey: 'Liu-2' };
    expect(exportRecords([original, duplicate, reserved]).map((row) => row.citationKey)).toEqual([
      'Liu',
      'Liu-3',
      'Liu-2',
    ]);
    expect(duplicate.citationKey).toBe('Liu');
  });
  it('does not claim a reference is unused on an incomplete scan', () => {
    const result = readManuscript('@a '.repeat(10001), 'md');
    expect(result.notice).toContain('10,000');
    expect(checkCitations(result, books).unused).toEqual([]);
  });
  it('combines field filters, quoted phrases, exclusions and ranges with source provenance', () => {
    const index = libraryIndex(books);
    expect(
      index
        .filter(
          referenceQuery(
            'author:pena title:"blue sky" year:2020..2022 has:doi file:notes -keyword:bird',
          ),
        )
        .map((row) => row.entry.key),
    ).toEqual(['sky']);
    expect(
      index.filter(referenceQuery('author:liu -title:maps -has:doi')).map((row) => row.entry.key),
    ).toEqual(['Meeting']);
    expect(index.filter(referenceQuery('key:Liu has:issues'))).toHaveLength(2);
    expect(index[0]!.issues).toContain('Duplicate key across libraries');
    expect(books[0]!.entries[0]!.issues).toEqual([]);
    expect(connections(index, index[0]!)[0]).toMatchObject({
      reason: 'Parent',
      row: { entry: { key: 'Meeting' } },
    });
    expect(connections(index, index[1]!)[0]).toMatchObject({
      reason: 'Referenced by',
      row: { entry: { key: 'Liu' } },
    });
  });
});

function folder(files: FileEntry[]) {
  const services = {
    list: vi.fn(async () => ({ entries: files, path: '/paper', parent: '/' })),
    resource: vi.fn(async (path: string): Promise<Resource> => ({
      entry: files.find((item) => item.path === path)!,
      id: path,
      url: '',
    })),
    read: vi.fn(async () => ({ text: '@book{a,title={Title}}', binary: false, truncated: false })),
    release: vi.fn(async () => {}),
  };
  return services as typeof services & PreviewContext['services'];
}
describe('folder citation scan', () => {
  it('reads only other visible regular bibliographies and releases each lease on success and failure', async () => {
    const services = folder([
      file('main.bib'),
      file('article.tex'),
      file('index.json'),
      file('valid.bib'),
      { ...file('other.bib'), parent: '/foreign' },
      { ...file('oversize.bib'), size: 16_000_001 },
      { ...file('shortcut.bib'), kind: 'symlink' },
      { ...file('hidden.bib'), hidden: true },
      file('denied.ris'),
    ]);
    services.read.mockRejectedValueOnce(new Error('access'));
    const result = await scanNearby(
      services,
      file('main.bib'),
      'libraries',
      new AbortController().signal,
    );
    expect(services.resource.mock.calls.map((args) => args[0])).toEqual([
      '/paper/denied.ris',
      '/paper/valid.bib',
    ]);
    expect(services.release).toHaveBeenCalledTimes(2);
    expect(result.libraries[0]?.file.name).toBe('valid.bib');
    expect(result.warnings.join(' ')).toContain('Skipped 2 files');
  });
  it('discards changed sources and releases grants when a scan is cancelled mid-read', async () => {
    const item = file('one.bib');
    const services = folder([item]);
    const controller = new AbortController();
    services.stat = vi.fn(async () => ({ ...item, modified: 2 }));
    expect(
      (await scanNearby(services, file('paper.md'), 'libraries', controller.signal)).libraries,
    ).toEqual([]);
    services.read.mockImplementationOnce(async () => {
      controller.abort();
      return { text: '', binary: false, truncated: false };
    });
    await expect(
      scanNearby(services, file('paper.md'), 'libraries', controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(services.release).toHaveBeenCalledTimes(2);
  });
  it('caps the number of files and reports the partial check', async () => {
    const services = folder(Array.from({ length: 15 }, (_, i) => file(i + '.bib')));
    const result = await scanNearby(
      services,
      file('main.md'),
      'libraries',
      new AbortController().signal,
    );
    expect(result.libraries).toHaveLength(12);
    expect(result.warnings.join(' ')).toContain('Skipped 3 files');
  });
});
