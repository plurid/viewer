/**
 * Text in scans and photos: read apart from the crawl, kept for a file's version, found with
 * its place, and gone as soon as its folder is turned off.
 */
import { copyFile, mkdir, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FileIndex } from '@/desktop/search/index-core';
import { ScanReaderUnavailable, type ScanText } from '@/desktop/search/scan-reader';
import type { DocumentData } from '@/domain/services';
import { temporaryRoot, trashTemporary } from '@tools/temporary';
import { deferred } from './support/deferred';

let root = '';
let index: FileIndex;
const files = () => path.join(root, 'Files');
const at = (name: string) => path.join(files(), name);
const line = (text: string): ScanText => ({
  evidence: [
    {
      source: 'scan:page 1',
      text,
      anchor: { kind: 'image', x: 0.1, y: 0.2, width: 0.5, height: 0.1 },
    },
  ],
  truncated: false,
});
const read = vi.fn(async (file: string, _pdf: boolean, _signal: AbortSignal) =>
  line('words in ' + path.basename(file)),
);
const close = vi.fn();
const extract = vi.fn(async (_file: string): Promise<string | DocumentData> => '');
const scope = (extra: object = {}) => ({
  roots: [files()],
  contentRoots: [files()],
  scanRoots: [files()],
  exclusions: [] as string[],
  paused: false,
  indexLimitMB: 2000,
  scanLimitMB: 1,
  ...extra,
});
const found = (query: string) =>
  index.query({ query, content: true }).entries.map((entry) => entry.name);
const settle = async () => {
  await index.settled();
  await index.scansSettled();
};
const open = () =>
  new FileIndex(path.join(root, 'search.db'), undefined, extract, undefined, { read, close });

beforeEach(async () => {
  root = await temporaryRoot('viewer-scan-index-');
  await mkdir(files());
  vi.clearAllMocks();
  read.mockImplementation(async (file) => line('words in ' + path.basename(file)));
  extract.mockImplementation(async () => '');
  index = open();
});
afterEach(async () => {
  await index.close();
  await trashTemporary(root);
});

it('reads only where it is on, the newest first, and marks the place of a match', async () => {
  await writeFile(at('old.jpg'), 'a');
  await utimes(at('old.jpg'), 1000, 1000);
  await writeFile(at('new.png'), 'b');
  await writeFile(at('notes.txt'), 'c');
  await writeFile(at('.hidden.png'), 'd');
  await writeFile(at('huge.png'), new Uint8Array(1_000_001));
  void index.configure(scope({ scanRoots: [] }));
  await settle();
  expect(read).not.toHaveBeenCalled();
  expect(index.status().scans).toBeUndefined();
  void index.configure(scope());
  await settle();
  expect(read.mock.calls.map(([file, pdf]) => [path.basename(file), pdf])).toEqual([
    ['new.png', false],
    ['old.jpg', false],
  ]);
  expect(index.status().scans).toEqual({ state: 'ready', read: 2, waiting: 0 });
  const result = index.query({ query: 'words old', content: true });
  expect(result.evidence).toMatchObject([
    { path: at('old.jpg'), quote: 'words in old.jpg', anchor: { kind: 'image', x: 0.1 } },
  ]);
  expect(close).toHaveBeenCalled();
});

it('changes the scan settings without crawling the folders again', async () => {
  await writeFile(at('page.png'), 'a');
  void index.configure(scope({ scanPaused: true }));
  await settle();
  expect(index.status().scans).toEqual({ state: 'paused', read: 0, waiting: 1 });
  // a crawl would find this one
  await writeFile(at('later.png'), 'b');
  void index.configure(scope());
  await settle();
  expect(read.mock.calls.map(([file]) => path.basename(file))).toEqual(['page.png']);
});

it('keeps what it read over a restart and a crawl, and reads a changed file again', async () => {
  await writeFile(at('page.png'), 'a');
  void index.configure(scope());
  await settle();
  await index.close();
  index = open();
  void index.configure(scope({ exclusions: ['nothing'] }));
  await settle();
  expect(read).toHaveBeenCalledTimes(1);
  expect(found('words')).toEqual(['page.png']);
  read.mockResolvedValue(line('another sentence'));
  await writeFile(at('page.png'), 'changed');
  await index.update(at('page.png'));
  expect(found('words')).toEqual([]);
  await settle();
  expect(found('another')).toEqual(['page.png']);
});

it('removes the text it read as soon as a folder is off, though the index is at its limit', async () => {
  await mkdir(at('Private'));
  await writeFile(at('Private/card.png'), 'a');
  await writeFile(at('scan.pdf'), 'b');
  extract.mockImplementation(async (file) =>
    file.endsWith('.pdf')
      ? {
          path: file,
          metadata: {},
          evidence: [{ source: 'metadata:title', text: 'Lease title' }],
          text: 'Lease title',
          truncated: false,
        }
      : '',
  );
  void index.configure(scope());
  await settle();
  expect(found('words').sort()).toEqual(['card.png', 'scan.pdf']);
  void index.configure(scope({ scanRoots: [], scanPaused: true }));
  vi.spyOn(index as unknown as { atLimit(): boolean }, 'atLimit').mockReturnValue(true);
  expect(found('words')).toEqual([]);
  // the document's own text stays
  expect(found('lease')).toEqual(['scan.pdf']);
});

it('leaves a PDF with text of its own alone, and reads one without', async () => {
  await writeFile(at('typed.pdf'), 'a');
  await writeFile(at('scan.pdf'), 'b');
  extract.mockImplementation(async (file) =>
    file.endsWith('typed.pdf')
      ? {
          path: file,
          metadata: {},
          evidence: [
            { source: 'page 1', text: 'typed '.repeat(40), anchor: { kind: 'pdf', page: 1 } },
          ],
          text: 'typed '.repeat(40),
          truncated: false,
        }
      : '',
  );
  void index.configure(scope());
  await settle();
  expect(read.mock.calls.map(([file, pdf]) => [path.basename(file), pdf])).toEqual([
    ['scan.pdf', true],
  ]);
  expect(index.status().scans).toEqual({ state: 'ready', read: 1, waiting: 0 });
});

it('does not hold back file updates, and stops at once when paused', async () => {
  await writeFile(at('page.png'), 'a');
  const reading = deferred<ScanText>();
  let signal: AbortSignal | undefined;
  read.mockImplementation((_file, _pdf, given) => {
    signal = given;
    given.addEventListener('abort', () => reading.reject(new Error('stopped')));
    return reading.promise;
  });
  void index.configure(scope());
  await index.settled();
  await vi.waitFor(() => expect(read).toHaveBeenCalled());
  expect(index.status()).toMatchObject({ running: false, scans: { state: 'reading', waiting: 1 } });
  await writeFile(at('fresh.txt'), 'b');
  await index.update(at('fresh.txt'));
  expect(found('fresh')).toEqual(['fresh.txt']);
  void index.configure(scope({ scanPaused: true }));
  expect(signal?.aborted).toBe(true);
  await settle();
  expect(index.status().scans).toEqual({ state: 'paused', read: 0, waiting: 1 });
});

it('skips a file it cannot open, gives up on one that stops the reader, and says a missing reader', async () => {
  await writeFile(at('denied.png'), 'a');
  await writeFile(at('damaged.png'), 'b');
  read.mockImplementation(async (file) => {
    if (file.endsWith('denied.png')) throw Object.assign(new Error('no'), { code: 'EACCES' });
    throw new Error('The text reader stopped.');
  });
  void index.configure(scope());
  await settle();
  expect(read).toHaveBeenCalledTimes(2);
  // the one that could not be opened is asked for again; the other when it changes
  expect(index.status().scans).toEqual({ state: 'ready', read: 1, waiting: 1 });
  read.mockRejectedValue(new ScanReaderUnavailable('missing'));
  await copyFile(at('damaged.png'), at('next.png'));
  await index.update(at('next.png'));
  await settle();
  expect(index.status().scans).toMatchObject({ state: 'unavailable', waiting: 2 });
});
