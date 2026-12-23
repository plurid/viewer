import type { FileEntry } from '@/domain/contracts';
import type { CodeRow } from '@/domain/barcodes/batch';
import type { FoundCode } from '@/domain/barcodes/found';
import { foundCodes } from '@/domain/barcodes/found';

/** A file of the folder `/Scans`, as a listing gives it. */
export function codeEntry(name: string, change: Partial<FileEntry> = {}): FileEntry {
  return {
    path: `/Scans/${name}`,
    name,
    parent: '/Scans',
    extension: name.includes('.') ? name.split('.').pop()! : '',
    kind: 'file',
    directory: false,
    size: 10,
    modified: 1,
    created: 1,
    hidden: false,
    mime: '',
    identity: '1:1',
    ...change,
  };
}
/** The codes a reader finds in one picture that holds these texts, one under the other. */
export const codesOf = (...texts: string[]): FoundCode[] =>
  foundCodes(
    { width: 100, height: 100 },
    texts.map((text, at) => {
      const top = 0.1 + (0.8 * at) / texts.length;
      const bottom = top + 0.4 / texts.length;
      return {
        symbology: 'QR',
        corners: [
          [0.1, top],
          [0.2, top],
          [0.2, bottom],
          [0.1, bottom],
        ],
        text,
      };
    }),
  ).codes;
export const codeRow = (name: string, text: string, place: { page?: number } = {}): CodeRow => ({
  file: codeEntry(name),
  code: codesOf(text)[0]!,
  ...place,
});
