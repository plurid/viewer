import { currentLanguage, tr } from '@/domain/language/text';
import { plural } from '@/domain/plural';
import { archiveHeadState } from './archive-headers';

/** The most Viewer reads of one file inside an archive, to show it or to extract it. */
export const archiveEntryLimit = 32_000_000;

/**
 * Why a file inside an archive stays closed. The preview never asks for a password:
 * Extract Here does. The other reasons are limits of the readers.
 */
export const archiveClosedReasons = ['encrypted', 'compression', 'size', 'special'] as const;
export type ArchiveClosed = (typeof archiveClosedReasons)[number];

/** What a closed entry's row says in place of its size. */
export const closedEntryLabels = {
  encrypted: 'Encrypted',
  compression: 'Unsupported compression',
  size: 'Over 32 MB',
  special: 'Not a regular file',
} as const satisfies Record<ArchiveClosed, string>;

/** The same in a sentence, for the row's tooltip and for a refused read. */
export const closedEntryDetails = {
  encrypted: 'This entry is encrypted. Extract Here asks for the password.',
  compression: 'This entry is compressed in a way Viewer does not read.',
  size: 'This entry is larger than 32 MB, the most Viewer opens from an archive.',
  special: 'This entry is a link or a special file, which Viewer does not open.',
} as const satisfies Record<ArchiveClosed, string>;

/** An entry that is missing, a folder, or closed for a reason its archive does not give. */
export const closedEntryMessage = 'Viewer can’t open this entry of the archive.';

interface ListedEntry {
  directory: boolean;
  closed?: ArchiveClosed;
}

/** One line above an archive's list when part of it stays closed; nothing when all of it opens. */
export function closedSummary(entries: readonly ListedEntry[]): string | undefined {
  const files = entries.filter((entry) => !entry.directory);
  const encrypted = files.filter((entry) => entry.closed === 'encrypted').length;
  const other = files.filter((entry) => entry.closed && entry.closed !== 'encrypted').length;
  const parts: string[] = [];
  if (encrypted && encrypted === files.length)
    parts.push(
      tr(
        'This archive is encrypted. Its files open once extracted: Extract Here asks for the password.',
      ),
    );
  else if (encrypted)
    parts.push(
      encrypted === 1
        ? tr('{encrypted} of {count} is encrypted. Extract Here asks for the password.', {
            encrypted: encrypted.toLocaleString(currentLanguage()),
            count: plural(files.length, 'file'),
          })
        : tr('{encrypted} of {count} are encrypted. Extract Here asks for the password.', {
            encrypted: encrypted.toLocaleString(currentLanguage()),
            count: plural(files.length, 'file'),
          }),
    );
  if (other)
    parts.push(
      other === 1
        ? other === 1
          ? tr('{count} is outside what Viewer reads: its row says why.', {
              count: plural(other, 'file'),
            })
          : tr('{count} is outside what Viewer reads: their rows say why.', {
              count: plural(other, 'file'),
            })
        : other === 1
          ? tr('{count} are outside what Viewer reads: its row says why.', {
              count: plural(other, 'file'),
            })
          : tr('{count} are outside what Viewer reads: their rows say why.', {
              count: plural(other, 'file'),
            }),
    );
  return parts.length ? parts.join(' ') : undefined;
}

/** Why Extract Here leaves an archive alone, one sentence for each reason. */
export const extractionRefusals = {
  encrypted:
    'This archive holds encrypted files, which this build of Viewer can’t extract. Nothing was extracted.',
  compression:
    'This archive holds files compressed in a way Viewer does not read. Nothing was extracted.',
  size: 'This archive holds a file larger than 32 MB, the most Extract Here takes. Nothing was extracted.',
  special: 'This archive holds links or special files. Nothing was extracted.',
} as const satisfies Record<ArchiveClosed, string>;

/** The refusal for an archive's closed entries, by the first reason in the order above. */
export function extractionRefusal(
  entries: readonly ListedEntry[],
): (typeof extractionRefusals)[ArchiveClosed] | undefined {
  const reason = archiveClosedReasons.find((candidate) =>
    entries.some((entry) => !entry.directory && entry.closed === candidate),
  );
  return reason && extractionRefusals[reason];
}

/** An archive whose names are encrypted with its files: nothing of it can be listed. */
export const encryptedArchiveMessage =
  'Its list of files is encrypted too. Extract Here asks for the password.';

/** One file of an archive that was split into several. */
export const splitArchiveMessage =
  'This file is one part of an archive split into several files. Extract Here opens it when all its parts are in the same folder.';

export interface SplitArchivePart {
  /** The kind of archive the name belongs to, as a person says it. */
  format: 'ZIP' | '7-Zip' | 'RAR' | 'archive';
  /** The part's number when the name carries one, from 1. */
  part?: number;
}

const splitFormats: Record<string, SplitArchivePart['format']> = {
  zip: 'ZIP',
  '7z': '7-Zip',
  rar: 'RAR',
};

/** A part of an archive cut by size: `photos.7z.001`. */
export const numberedPart = /\.(zip|7z|rar|tar|tgz|tar\.(?:gz|xz|bz2|zst))\.(\d{3,4})$/i;

/**
 * A part of a split archive: `photos.zip.001`, `photos.7z.002` and `photos.z01` by their names.
 * A RAR volume (`photos.part2.rar`, `photos.r00`) is known by its first bytes, since a whole
 * archive can carry such a name; its name then gives the number. The last part of a split ZIP is
 * named `.zip` like a whole one: its reader knows it by its end record.
 */
export function splitArchivePart(name: string, head?: Uint8Array): SplitArchivePart | undefined {
  const numbered = numberedPart.exec(name);
  if (numbered)
    return {
      format: splitFormats[numbered[1]!.toLowerCase()] ?? 'archive',
      part: Number(numbered[2]),
    };
  const zip = /\.z(\d{2,3})$/i.exec(name);
  if (zip) return { format: 'ZIP', part: Number(zip[1]) };
  if (!head || archiveHeadState(head) !== 'split') return undefined;
  const volume = /\.part(\d{1,4})\.rar$/i.exec(name);
  if (volume) return { format: 'RAR', part: Number(volume[1]) };
  // the older names: photos.rar, then photos.r00, photos.r01
  const older = /\.r(\d{2})$/i.exec(name);
  if (older) return { format: 'RAR', part: Number(older[1]) + 2 };
  return undefined;
}

/** "Part 2 of a split RAR archive", for the place a file's kind is said. */
export function splitArchivePartLabel(part: SplitArchivePart): string {
  const kind =
    part.format === 'archive' ? tr('archive') : tr('{format} archive', { format: part.format });
  return part.part
    ? tr('Part {part} of a split {kind}', { part: part.part, kind })
    : tr('Part of a split {kind}', { kind });
}

/** What to do with a part, under its label. */
export const splitArchiveAdvice =
  'Extract Here puts the parts together. All of them must be in the same folder.';
