import type { FileEntry } from '../../domain/contracts';

/**
 * Thumbnails of server pictures this window has received, so a tile scrolled back into view shows
 * its picture at once. Keyed by the picture's version and the size shown, and bounded as the
 * thumbnails of this Mac's files are.
 */
const cache = new Map<string, string>();
let bytes = 0;
const limits = { entries: 256, bytes: 12_000_000 };

/** A request under way, and how many tiles wait for it: the last one to go stops it. */
interface Pending {
  url: Promise<string>;
  requestID: string;
  waiting: number;
  settled: boolean;
}
const pending = new Map<string, Pending>();

const keyOf = (entry: FileEntry, size: number) =>
  [entry.path, entry.identity, entry.modified, entry.size, size].join('\0');

function forget(key: string): void {
  const url = cache.get(key);
  if (url === undefined) return;
  cache.delete(key);
  bytes -= url.length;
}

/** A thumbnail received before for this version of the picture; nothing when there is none. */
export function cachedServerThumbnail(entry: FileEntry, size: number): string | undefined {
  const key = keyOf(entry, size);
  const url = cache.get(key);
  if (url === undefined) return undefined;
  // most recently used last, so eviction takes the oldest
  cache.delete(key);
  cache.set(key, url);
  return url;
}

/**
 * Asks the desktop for a server picture's thumbnail, once however many tiles show it. `leave` says
 * a tile no longer shows it, because it scrolled away or its folder changed: when no tile waits any
 * more, the request stops, and the server reads no more of the picture for it.
 */
export function requestServerThumbnail(
  entry: FileEntry,
  size: number,
): { url: Promise<string>; leave(): void } {
  const key = keyOf(entry, size);
  let request = pending.get(key);
  if (!request) {
    const requestID = crypto.randomUUID();
    const made: Pending = {
      requestID,
      waiting: 0,
      settled: false,
      url: window.viewer.thumbnail(entry.path, size, requestID).then((url) => {
        if (url && pending.get(key) === made) {
          forget(key);
          cache.set(key, url);
          bytes += url.length;
          for (const old of cache.keys()) {
            if (cache.size <= limits.entries && bytes <= limits.bytes) break;
            forget(old);
          }
        }
        return url;
      }),
    };
    const settled = () => {
      made.settled = true;
      if (pending.get(key) === made) pending.delete(key);
    };
    made.url.then(settled, settled);
    pending.set(key, made);
    request = made;
  }
  const mine = request;
  mine.waiting++;
  let left = false;
  return {
    url: mine.url,
    leave: () => {
      if (left) return;
      left = true;
      mine.waiting--;
      if (mine.waiting > 0 || mine.settled) return;
      if (pending.get(key) === mine) pending.delete(key);
      void window.viewer.release(mine.requestID).catch(() => {});
    },
  };
}
