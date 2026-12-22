import { currentLanguage, tr } from '@/domain/language/text';
import type { FileEntry } from '@/domain/contracts';
import { plural } from '@/domain/plural';
import { parseFileQuery, QueryError } from '@/domain/search/query';
import type { FileQuery } from '@/domain/search/query';
import { remoteLimits } from './limits';
import { parseRemoteLocation } from './location';

/**
 * A search for names under one server folder (ADR 0023, package 12): a walk over SFTP that reads
 * each folder's names, never what a link leads to, and stops at bounds `remoteLimits` holds.
 * Nothing of it is kept on the server or on this Mac.
 */

/** A bound that ended a search on a server before it had read every folder. */
export type RemoteSearchBound = 'items' | 'folders' | 'results' | 'time';

/** What a search on a server found since its last report, and how far it has come. */
export interface RemoteSearchBatch {
  id: string;
  /** Matches found since the last report. */
  entries: FileEntry[];
  done: boolean;
  /** Items looked at so far: each name a folder holds, a hidden one only while those are shown. */
  visited: number;
  /** Folders read so far, those that could not be read included. */
  folders: number;
  /** Folders that could not be read, and were left out. */
  skipped: number;
  /** Items whose names are not text Viewer can read: counted, never shown. */
  unreadable: number;
  /** Folders holding more items than one listing reads: only their first ones were searched. */
  cut: number;
  /** The bound that ended the search, and its value. */
  stopped?: { bound: RemoteSearchBound; value: number };
  /** Folders more than this many levels below the searched one were left out. */
  deeper?: number;
  /** A Trash of the account was met under the searched folder, and left out. */
  trash?: boolean;
  /** Why the search ended before it finished: the connection's own words. */
  error?: string;
}

/** What a search on a server says of a query that names Finder tags, which only this Mac keeps. */
export const remoteSearchTagProblem =
  'Finder tags are kept on this Mac. Items on a server have none to search for.';

/**
 * A server search's query, read as a folder search on this Mac reads it (domain/search/query.ts):
 * the same words, terms and folding of case and accents. One that asks for Finder tags is refused.
 */
export function remoteSearchQuery(text: string, now = Date.now()): FileQuery {
  const query = parseFileQuery(text, now);
  if (query.tags.length) throw new QueryError(remoteSearchTagProblem, 0);
  return query;
}

const count = (value: number) => value.toLocaleString(currentLanguage());

function duration(milliseconds: number): string {
  const seconds = Math.round(milliseconds / 1000);
  return seconds >= 60 && seconds % 60 === 0
    ? plural(seconds / 60, 'minute')
    : plural(Math.max(1, seconds), 'second');
}

/** The sentence for the bound that stopped a search: "Stopped after 100,000 items." */
export function remoteSearchStop(stopped: NonNullable<RemoteSearchBatch['stopped']>): string {
  switch (stopped.bound) {
    case 'items':
      return tr('Stopped after {count}.', { count: plural(stopped.value, 'item') });
    case 'folders':
      return tr('Stopped after {count}.', { count: plural(stopped.value, 'folder') });
    case 'results':
      return tr('Stopped after {count}.', { count: plural(stopped.value, 'match', 'matches') });
    case 'time':
      return tr('Stopped after {duration}.', { duration: duration(stopped.value) });
  }
}

/** Whether a finished search may have left matches out. */
export function remoteSearchPartial(batch: RemoteSearchBatch): boolean {
  return (
    !!batch.stopped ||
    !!batch.error ||
    !!batch.deeper ||
    batch.skipped > 0 ||
    batch.cut > 0 ||
    batch.unreadable > 0
  );
}

/**
 * How a search stands, in a few words: while it runs, how many items it has looked at; once it
 * has ended, the bound or failure that ended it, or whether it read everything.
 */
export function remoteSearchState(batch: RemoteSearchBatch | undefined, cancelled = false): string {
  if (cancelled) return tr('Search stopped');
  if (!batch?.done)
    return tr('Searching folders… {count} checked', { count: plural(batch?.visited ?? 0, 'item') });
  if (batch.error) return batch.error;
  if (batch.stopped) return remoteSearchStop(batch.stopped);
  return remoteSearchPartial(batch) ? tr('Partial coverage') : tr('Search finished');
}

/** Everything a search says of what it read and left out, a sentence each. */
export function remoteSearchNotes(batch: RemoteSearchBatch): string[] {
  const notes = [
    tr('{count} checked in {count2}.', {
      count: plural(batch.visited, 'item'),
      count2: plural(batch.folders, 'folder'),
    }),
  ];
  if (batch.stopped) notes.push(remoteSearchStop(batch.stopped));
  if (batch.deeper)
    notes.push(
      tr('Folders more than {count} below this one were not searched.', {
        count: plural(batch.deeper, 'level'),
      }),
    );
  if (batch.cut)
    notes.push(
      tr('Only the first {count} items of {count2} were searched.', {
        count: count(remoteLimits.listingEntries),
        count2: plural(batch.cut, 'folder'),
      }),
    );
  if (batch.skipped)
    notes.push(tr('{count} could not be read.', { count: plural(batch.skipped, 'folder') }));
  if (batch.unreadable)
    notes.push(
      batch.unreadable === 1
        ? '1 item is not shown: its name is not text Viewer can read.'
        : tr('{count} items are not shown: their names are not text Viewer can read.', {
            count: count(batch.unreadable),
          }),
    );
  if (batch.trash) notes.push('The Trash of your account on the server is not searched.');
  if (batch.error) notes.push(batch.error);
  return notes;
}

/**
 * Where a match is, as its folder below the searched one: `assets/css`, or nothing for an item of
 * the searched folder itself.
 */
export function remoteSearchFolder(root: string, entry: Pick<FileEntry, 'parent'>): string {
  const base = parseRemoteLocation(root).path;
  const folder = parseRemoteLocation(entry.parent).path;
  if (folder === base) return '';
  const prefix = base === '/' ? '/' : base + '/';
  return folder.startsWith(prefix) ? folder.slice(prefix.length) : folder;
}
