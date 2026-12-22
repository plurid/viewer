import type { FileEntry } from '@/domain/contracts';

/** An archive with a password, and the folder its files go beside it in. */
export interface LockedArchive {
  entry: FileEntry;
  destination: string;
}

async function locked(entry: FileEntry): Promise<boolean> {
  try {
    return (await window.viewer.archiveLock(entry.path)) === 'locked';
  } catch {
    // what is wrong with it is said by the job, beside the other operations
    return false;
  }
}

/**
 * Extracts each archive beside itself, or into `directory`. Those that need a password are not
 * started: they are returned, for a dialog to ask.
 */
export async function extractArchives(
  entries: readonly FileEntry[],
  directory?: string,
): Promise<LockedArchive[]> {
  const waiting: LockedArchive[] = [];
  // search results come from many folders and have no folder of their own
  const byFolder = new Map<string, string[]>();
  for (const entry of entries) {
    const destination = directory ?? entry.parent;
    if (await locked(entry)) waiting.push({ entry, destination });
    else byFolder.set(destination, [...(byFolder.get(destination) ?? []), entry.path]);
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
  if ((await window.viewer.archiveLock(entry.path, password)) === 'locked') return false;
  await window.viewer.operate({ kind: 'extract', sources: [entry.path], destination, password });
  return true;
}
