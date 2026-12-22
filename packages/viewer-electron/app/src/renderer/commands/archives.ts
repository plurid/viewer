import type { ArchiveLock, FileEntry } from '@/domain/contracts';

/** An archive with a password, and the folder its files go beside it in. */
export interface LockedArchive {
  entry: FileEntry;
  destination: string;
}

async function lockOf(entry: FileEntry): Promise<ArchiveLock> {
  try {
    return await window.viewer.archiveLock(entry.path);
  } catch {
    // what is wrong with it is said by the job, beside the other operations
    return { state: 'open', first: entry.path };
  }
}

/**
 * Extracts each archive beside itself, or into `directory`. Those that need a password are not
 * started: they are returned, for a dialog to ask. The parts of one split archive are one archive,
 * however many of them are selected.
 */
export async function extractArchives(
  entries: readonly FileEntry[],
  directory?: string,
): Promise<LockedArchive[]> {
  const waiting: LockedArchive[] = [];
  // search results come from many folders and have no folder of their own
  const taken = new Set<string>();
  const byFolder = new Map<string, string[]>();
  for (const entry of entries) {
    const destination = directory ?? entry.parent;
    const { state, first } = await lockOf(entry);
    if (taken.has(first)) continue;
    taken.add(first);
    if (state === 'locked') waiting.push({ entry, destination });
    else byFolder.set(destination, [...(byFolder.get(destination) ?? []), first]);
  }
  for (const [destination, sources] of byFolder)
    await window.viewer.operate({ kind: 'extract', sources, destination });
  return waiting;
}

/** Tries the password, and starts the extraction when it opens the archive. */
export async function extractWithPassword(
  { entry, destination }: LockedArchive,
  password: string,
): Promise<boolean> {
  const { state, first } = await window.viewer.archiveLock(entry.path, password);
  if (state === 'locked') return false;
  await window.viewer.operate({ kind: 'extract', sources: [first], destination, password });
  return true;
}
