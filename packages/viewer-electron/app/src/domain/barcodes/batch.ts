/** READING MANY FILES FOR CODES: which files are read, the rows found in them, and their CSV. */
import type { FileEntry } from '@/domain/contracts';
import { tr } from '@/domain/language/text';
import { layoutFileKind } from '@/domain/layout/sources';
import type { EvidenceNavigation } from '@/domain/files/inspection';
import { sourceVersion } from '@/domain/files/inspection';
import type { TableBounds } from '@/domain/previews/documents/table-selection';
import type { WorkbookRow } from '@/domain/previews/documents/office';
import { codeSymbologyLabel } from './content';
import type { CodeCorners, FoundCode } from './found';

export const codeBatchLimits = {
  /** Files read in one go. */
  files: 500,
  /** Pages read of one PDF. */
  pagesPerFile: 200,
  /** Pages read of all PDFs together. */
  pages: 2000,
  /** Codes listed. */
  codes: 5000,
  /** Characters the listed codes hold together: a code can hold thousands. */
  characters: 4_000_000,
  /** Files open at once. */
  parallel: 2,
  /** Pixels on a drawn page's longer side: about 260 to the inch for A4 and Letter. */
  pageSide: 3072,
} as const;
/** The most characters of CSV the desktop writes: every listed code, quoted, with its file. */
export const codeTableTextLimit = 24_000_000;
/** A table of codes to save as a new file. */
export interface CodeTableRequest {
  /** The folder the file is made in. */
  destination: string;
  /** The file's name, ending in `.csv`. */
  name: string;
  csv: string;
}

export type CodeFileKind = 'image' | 'pdf';
/** How codes are read from a file, by its extension; undefined for a file that is not read. */
export function codeFileKind(
  entry: Pick<FileEntry, 'directory' | 'extension'>,
): CodeFileKind | undefined {
  const kind = layoutFileKind(entry);
  return kind === 'drawing' ? undefined : kind;
}

/** What a selection or a folder comes to before anything is read. */
export interface CodeBatchPlan {
  files: FileEntry[];
  /** Images and PDFs past the limit: they are not read. */
  over: number;
  /** Files with iCloud or another provider: reading them would download them. */
  notDownloaded: FileEntry[];
  /** Files that are neither an image nor a PDF. */
  others: number;
  /** Folders inside: only the folder's own files are read. */
  folders: number;
}
export function planCodeBatch(entries: readonly FileEntry[]): CodeBatchPlan {
  const readable = entries.filter((entry) => codeFileKind(entry));
  const here = readable.filter((entry) => !entry.notDownloaded);
  const folders = entries.filter((entry) => entry.directory).length;
  return {
    files: here.slice(0, codeBatchLimits.files),
    over: Math.max(0, here.length - codeBatchLimits.files),
    notDownloaded: readable.filter((entry) => entry.notDownloaded),
    others: entries.length - readable.length - folders,
    folders,
  };
}

/** One code of one file. */
export interface CodeRow {
  file: FileEntry;
  /** The PDF's page, from 1. */
  page?: number;
  code: FoundCode;
}

/** What makes two codes the same content; undefined where not all of the content is known. */
export function codeContentKey(code: FoundCode): string | undefined {
  if (code.text !== undefined) return 'text:' + code.text;
  return code.bytes && !code.bytes.hex.endsWith('…') ? 'bytes:' + code.bytes.hex : undefined;
}
/** How many rows hold each content. */
export function countContents(rows: readonly CodeRow[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { code } of rows) {
    const key = codeContentKey(code);
    if (key !== undefined) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * A code's content as one text. A password or shared secret is left out and said to be: a table
 * is copied, saved and passed on, and Show Codes on the file itself still shows it.
 */
export function codeContentText({ text, bytes, content }: FoundCode): string {
  if (content.fields.some((field) => field.secret))
    return content.fields
      .map((field) => `${field.label}: ${field.secret ? tr('left out') : field.value}`)
      .join('; ');
  if (text !== undefined) return text;
  return bytes ? `${content.summary}: ${bytes.hex}` : content.summary;
}

/** What the shared table shows: its headers, each column's share of the room, and its rows. */
export interface CodeTable {
  headers: string[];
  weights: number[];
  rows: WorkbookRow[];
}
/**
 * The rows as the shared table shows them, numbered from 1. A column with nothing in any row, such
 * as the page of a picture, is left out: the room is for what the codes hold.
 */
export function codeTable(rows: readonly CodeRow[]): CodeTable {
  const counts = countContents(rows);
  const timesFound = ({ code }: CodeRow) => counts.get(codeContentKey(code) ?? '') ?? 1;
  const columns: { header: string; weight: number; value: (row: CodeRow) => string }[] = [
    { header: tr('File name'), weight: 2, value: ({ file }) => file.name },
    {
      header: tr('Page'),
      weight: 0,
      value: ({ page }) => (page === undefined ? '' : String(page)),
    },
    {
      header: tr('Kind of code'),
      weight: 0.5,
      value: ({ code }) => codeSymbologyLabel(code.symbology),
    },
    { header: tr('Content'), weight: 5, value: ({ code }) => codeContentText(code) },
    {
      header: tr('Repeated'),
      weight: 0,
      value(row) {
        const times = timesFound(row);
        return times > 1 ? tr('{times} times', { times }) : '';
      },
    },
  ];
  const filled = columns
    .map(({ header, weight, value }) => ({ header, weight, values: rows.map(value) }))
    .filter(({ values }) => values.some(Boolean));
  return {
    headers: filled.map(({ header }) => header),
    weights: filled.map(({ weight }) => weight),
    rows: rows.map((_, index) => ({
      row: index + 1,
      cells: filled.map(({ values }, column) => ({ column: column + 1, value: values[index]! })),
    })),
  };
}

/**
 * A spreadsheet runs a cell that begins with one of these as a formula, also after spaces it
 * trims and in the full-width forms some of them read alike.
 */
const startsFormula = /^[\s\u0000-\u001f]*[=+\-@\uff1d\uff0b\uff0d\uff20]|^[\t\r\n]/;
/** The text, with an apostrophe before one a spreadsheet would run as a formula. */
export const harmlessCell = (value: string): string =>
  startsFormula.test(value) ? "'" + value : value;

const csvCell = (value: string) => '"' + harmlessCell(value).replaceAll('"', '""') + '"';
/** Every row as CSV. The byte order mark makes a spreadsheet read it as UTF-8. */
export function codeTableCSV(rows: readonly CodeRow[]): string {
  const counts = countContents(rows);
  const headers = [
    tr('File name'),
    tr('Folder'),
    tr('Page'),
    tr('Kind of code'),
    tr('Content'),
    tr('Times found'),
  ];
  const lines = rows.map(({ file, page, code }) => [
    file.name,
    file.parent,
    page === undefined ? '' : String(page),
    codeSymbologyLabel(code.symbology),
    codeContentText(code),
    String(counts.get(codeContentKey(code) ?? '') ?? 1),
  ]);
  return (
    '\ufeff' + [headers, ...lines].map((cells) => cells.map(csvCell).join(',') + '\r\n').join('')
  );
}
/** The table's rows with every cell harmless, for a copy that is pasted into a spreadsheet. */
export const harmlessRows = (rows: readonly WorkbookRow[], range: TableBounds): WorkbookRow[] =>
  rows.slice(range.fromRow - 1, range.toRow).map(({ row, cells }) => ({
    row,
    cells: cells.map((cell) => ({ ...cell, value: harmlessCell(cell.value) })),
  }));

/** Where a row's code is: its file, at its page, with the code outlined. */
export function codeEvidence({ file, page, code }: CodeRow): EvidenceNavigation {
  const target = { path: file.path, version: sourceVersion(file), quote: '' };
  const region = code.corners.map(([x, y]): [number, number] => [x, y]);
  if (page !== undefined)
    return { ...target, anchor: { kind: 'pdf', page, region, search: false } };
  return { ...target, anchor: { kind: 'image', ...bounds(code.corners), polygon: region } };
}
function bounds(corners: CodeCorners) {
  const across = corners.map(([x]) => x);
  const down = corners.map(([, y]) => y);
  const x = Math.min(...across);
  const y = Math.min(...down);
  return { x, y, width: Math.max(...across) - x, height: Math.max(...down) - y };
}
