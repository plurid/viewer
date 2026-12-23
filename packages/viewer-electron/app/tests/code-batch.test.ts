import { describe, expect, it, vi } from 'vitest';
import { Codes } from '@/desktop/barcodes/codes';
import type { DetectedPicture } from '@/desktop/barcodes/detector';
import {
  codeBatchLimits,
  codeContentText,
  codeEvidence,
  codeFileKind,
  codeTable,
  codeTableCSV,
  countContents,
  harmlessCell,
  harmlessRows,
  planCodeBatch,
} from '@/domain/barcodes/batch';
import { parseDelimited } from '@/domain/previews/data/delimited';
import { codeEntry, codeRow } from './support/code-rows';

describe('what a reading takes', () => {
  it('reads images and PDFs, and counts everything else', () => {
    expect(codeFileKind({ directory: false, extension: 'PDF' })).toBe('pdf');
    expect(codeFileKind({ directory: false, extension: 'heic' })).toBe('image');
    expect(codeFileKind({ directory: false, extension: 'dxf' })).toBeUndefined();
    const plan = planCodeBatch([
      codeEntry('a.png'),
      codeEntry('b.pdf'),
      codeEntry('c.txt'),
      codeEntry('Inside', { directory: true, kind: 'directory' }),
      codeEntry('cloud.jpg', { notDownloaded: true }),
    ]);
    expect(plan.files.map((file) => file.name)).toEqual(['a.png', 'b.pdf']);
    expect(plan.notDownloaded.map((file) => file.name)).toEqual(['cloud.jpg']);
    expect([plan.others, plan.folders, plan.over]).toEqual([1, 1, 0]);
  });
  it('stops at the file limit and says how many are past it', () => {
    const many = Array.from({ length: codeBatchLimits.files + 3 }, (_, at) =>
      codeEntry(`${at}.png`),
    );
    const plan = planCodeBatch(many);
    expect([plan.files.length, plan.over]).toEqual([codeBatchLimits.files, 3]);
  });
});

describe('the table', () => {
  it('names the file, page, kind and content, and marks repeated content', () => {
    const rows = [
      codeRow('a.pdf', 'Bin 12', { page: 3 }),
      codeRow('b.png', 'Bin 12'),
      codeRow('b.png', 'Bin 13'),
    ];
    expect(countContents(rows).get('text:Bin 12')).toBe(2);
    const table = codeTable(rows);
    expect(table.headers).toEqual(['File name', 'Page', 'Kind of code', 'Content', 'Repeated']);
    expect(table.rows.map((row) => row.cells.map((cell) => cell.value))).toEqual([
      ['a.pdf', '3', 'QR code', 'Bin 12', '2 times'],
      ['b.png', '', 'QR code', 'Bin 12', '2 times'],
      ['b.png', '', 'QR code', 'Bin 13', ''],
    ]);
  });
  it('leaves out a column with nothing in any row', () => {
    const table = codeTable([codeRow('b.png', 'Bin 12'), codeRow('b.png', 'Bin 13')]);
    expect(table.headers).toEqual(['File name', 'Kind of code', 'Content']);
    expect(table.weights).toHaveLength(3);
    expect(table.rows[1]!.cells).toEqual([
      { column: 1, value: 'b.png' },
      { column: 2, value: 'QR code' },
      { column: 3, value: 'Bin 13' },
    ]);
  });
  it('leaves secrets out, and still tells two passwords apart', () => {
    const one = codeRow('a.png', 'WIFI:T:WPA;S:Office;P:first-secret;;');
    const two = codeRow('b.png', 'WIFI:T:WPA;S:Office;P:other-secret;;');
    expect(codeContentText(one.code)).toContain('left out');
    expect(codeTableCSV([one, two])).not.toMatch(/first-secret|other-secret/);
    expect([...countContents([one, two]).values()]).toEqual([1, 1]);
  });
  it('points at the code in its file, at its page', () => {
    expect(codeEvidence(codeRow('a.pdf', 'x', { page: 7 })).anchor).toMatchObject({
      kind: 'pdf',
      page: 7,
    });
    expect(codeEvidence(codeRow('a.png', 'x')).anchor).toMatchObject({ kind: 'image', x: 0.1 });
  });
});

describe('CSV a spreadsheet can open', () => {
  it.each([
    '=1+1',
    '+40721000000',
    '-2',
    '@SUM(A1)',
    '  =1',
    '\t=1',
    '\r=1',
    '\nplain',
    '\u0000=1',
    '\uff1d1+1',
  ])('makes %j harmless', (value) => expect(harmlessCell(value)).toBe("'" + value));
  it.each(['https://example.com/?a=1', 'a=b', '5901234123457', ''])('leaves %j as it is', (value) =>
    expect(harmlessCell(value)).toBe(value),
  );
  it('keeps quotes, commas and lines inside their cells, for names too', () => {
    const csv = codeTableCSV([codeRow('=cmd.png', '=HYPERLINK("https://x.example","a,b")\nnext')]);
    expect(csv.startsWith('\ufeff"File name"')).toBe(true);
    const [, cells] = parseDelimited(csv.slice(1), ',').rows;
    expect(cells![0]).toBe("'=cmd.png");
    expect(cells![4]).toBe('\'=HYPERLINK("https://x.example","a,b")\nnext');
    expect(cells![5]).toBe('1');
  });
  it('makes copied rows harmless too', () => {
    const table = codeTable([codeRow('a.png', 'safe'), codeRow('b.png', '=1')]);
    const range = { fromRow: 2, toRow: 2, fromColumn: 1, toColumn: 3 };
    expect(harmlessRows(table.rows, range)[0]!.cells[2]!.value).toBe("'=1");
  });
});

describe('the desktop reader', () => {
  const empty: DetectedPicture = { width: 1, height: 1, codes: [] };
  const signal = new AbortController().signal;

  it('reads two pictures at once and holds eight pages at most', async () => {
    const answers: (() => void)[] = [];
    const detect = vi.fn(
      () => new Promise<DetectedPicture>((resolve) => answers.push(() => resolve(empty))),
    );
    const codes = new Codes({ detect, picture: vi.fn() });
    const pages = Array.from({ length: 8 }, () => codes.inPage(new Uint8Array(1), signal));
    await expect(codes.inPage(new Uint8Array(1), signal)).rejects.toThrow('Too many pages');
    expect(detect).toHaveBeenCalledTimes(2);
    while (answers.length) {
      answers.shift()!();
      await new Promise((resolve) => setImmediate(resolve));
    }
    await Promise.all(pages);
    expect(detect).toHaveBeenCalledTimes(8);
  });
  it('takes no picture for a file canceled while it waited, and frees one that fails', async () => {
    const release = vi.fn();
    const picture = vi.fn(async () => ({ data: new Uint8Array(1), release }));
    const codes = new Codes({
      detect: async () => Promise.reject(new Error('unreadable')),
      picture,
    });
    await expect(codes.inFile('/a.png', AbortSignal.abort())).rejects.toThrow();
    expect(picture).not.toHaveBeenCalled();
    await expect(codes.inFile('/a.png', signal)).rejects.toThrow('unreadable');
    expect(release).toHaveBeenCalledOnce();
  });
});
