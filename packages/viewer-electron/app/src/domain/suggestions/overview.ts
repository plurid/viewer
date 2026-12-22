import { tr } from '@/domain/language/text';
import type { FileEntry } from '@/domain/contracts';
import { extractedFolderName } from '@/domain/operations/extract';
import { archive } from './rules';

/**
 * OVERVIEW: what may need a look across the person's files, as searches of the filename index.
 * Each is a query in the search language (docs/reference/search.md) over a known place or every
 * indexed location. The Overview plane counts the matches; Show all opens them as a search, where
 * the person selects and acts with the usual commands. Nothing here changes a file.
 */
export type OverviewPlace = 'downloads' | 'desktop' | 'everywhere';

export interface OverviewQuery {
  /** Stable: the card's key. */
  id: string;
  title: string;
  /** Why it is worth a look, one short line. */
  detail: string;
  query: string;
  place: OverviewPlace;
  /** Which matches a card shows first: the largest, or the latest. */
  order?: 'size' | 'modified';
  /** Matches the index cannot decide alone: archives with their extracted folder beside them,
   * which the card checks one by one. */
  check?: 'extracted';
}

export const overviewQueries: readonly OverviewQuery[] = [
  {
    id: 'downloads.installers',
    title: tr('Old installers'),
    detail: tr('Disk images and packages in Downloads, older than a week'),
    query: 'ext:dmg,pkg modified>7d',
    place: 'downloads',
  },
  {
    id: 'archives.extracted',
    title: tr('Archives already extracted'),
    detail: tr('The folder Extract Here made is beside them'),
    query: 'ext:zip,tar,tgz,gz',
    place: 'everywhere',
    check: 'extracted',
  },
  {
    id: 'files.large',
    title: tr('Files over 1 GB'),
    detail: tr('The quickest space to win back'),
    query: 'is:file size>1gb',
    place: 'everywhere',
  },
  {
    id: 'desktop.screenshots',
    title: tr('Screenshots on the Desktop'),
    detail: tr('Captures that could share a folder'),
    query: '~"^(Screenshot|Screen Shot|Screen Recording|CleanShot)"',
    place: 'desktop',
  },
  {
    id: 'downloads.stale',
    title: tr('Old downloads'),
    detail: tr('Files in Downloads unchanged for three months'),
    query: 'is:file modified>3mo',
    place: 'downloads',
  },
  {
    id: 'pdfs.large',
    title: tr('PDFs over 10 MB'),
    detail: tr('Optimize often makes them much smaller'),
    query: 'ext:pdf size>10mb',
    place: 'everywhere',
  },
  {
    id: 'names.copies',
    title: tr('Files named as copies'),
    detail: tr('Names ending " copy" or "(1)"; Find duplicates compares contents'),
    query: '~"( copy( [0-9]+)?| \\([0-9]+\\))(\\.[^.]+)?$"',
    place: 'everywhere',
  },
  {
    id: 'photos.heic',
    title: tr('HEIC photos'),
    detail: tr('They open in fewer apps than JPEG'),
    query: 'ext:heic,heif',
    place: 'everywhere',
  },
  {
    id: 'files.recent',
    title: tr('Changed this week'),
    detail: tr('Where your work has been'),
    query: 'is:file modified<7d',
    place: 'everywhere',
    order: 'modified',
  },
];

/** The folder Extract here makes beside an archive; undefined for a file that is not one. */
export function extractedFolder(entry: FileEntry): string | undefined {
  if (entry.directory || !archive(entry)) return undefined;
  const stem = extractedFolderName(entry.name);
  if (!stem) return undefined;
  const separator = entry.parent.includes('\\') && !entry.parent.includes('/') ? '\\' : '/';
  return entry.parent.replace(/[\\/]+$/, '') + separator + stem;
}

/** How many archives a card checks for their folder: one look each. */
export const extractedChecks = 200;

/** The folder a place searches; undefined for every indexed location. */
export function overviewRoot(place: OverviewPlace, home: string): string | undefined {
  const separator = home.includes('\\') && !home.includes('/') ? '\\' : '/';
  const base = home.replace(/[\\/]+$/, '');
  if (place === 'downloads') return base + separator + 'Downloads';
  if (place === 'desktop') return base + separator + 'Desktop';
  return undefined;
}

export interface OverviewSummary {
  count: number;
  /** More matched than were read: the count is a lower bound. */
  more: boolean;
  bytes: number;
  /** The matches a card names, in its order. */
  top: FileEntry[];
}

/** A card's numbers from the matches read. */
export function summarize(
  entries: readonly FileEntry[],
  more: boolean,
  order: OverviewQuery['order'] = 'size',
  shown = 4,
): OverviewSummary {
  const files = entries.filter((entry) => !entry.directory);
  return {
    count: entries.length,
    more,
    bytes: files.reduce((sum, entry) => sum + entry.size, 0),
    top: files
      .toSorted((a, b) =>
        order === 'modified' ? b.modified - a.modified : b.size - a.size || b.modified - a.modified,
      )
      .slice(0, shown),
  };
}
