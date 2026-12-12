import type { FileEntry } from '../../domain/contracts';
import { bibliographyFile } from '../../domain/previews/bibliography/formats';
import { manuscriptFormats } from '../../domain/previews/bibliography/manuscript';
import { plural } from '../../domain/plural';
import type { PreviewContext } from './contracts';

export interface ResearchFolders {
  extra: string[];
  recursive: boolean;
}
export const localFolder: ResearchFolders = { extra: [], recursive: false };
export const maximumExtra = 7;

export function researchLabel(file: FileEntry, base: string) {
  const prefix = base === '/' ? base : base + '/';
  return file.path.startsWith(prefix) ? file.path.slice(prefix.length) : file.path;
}

function visibleChild(file: FileEntry, parent: string) {
  return (
    !file.hidden &&
    !file.name.startsWith('.') &&
    !file.name.includes('/') &&
    file.parent === parent &&
    file.path === (parent === '/' ? '' : parent) + '/' + file.name
  );
}

/** Only descend through visible directories returned by the desktop. Bibliography fields
 * and manuscript paths never supply a directory, even for an attachment. */
export async function researchFiles(
  services: PreviewContext['services'],
  source: FileEntry,
  folders: ResearchFolders,
  signal: AbortSignal,
  observe?: (folder: string) => void,
) {
  const libraries: FileEntry[] = [],
    manuscripts: FileEntry[] = [],
    pdfs: FileEntry[] = [];
  const warnings: string[] = [];
  const queue = new Map<string, FileEntry | undefined>();
  queue.set(source.parent, undefined);
  for (const root of folders.extra.slice(0, maximumExtra)) queue.set(root, undefined);
  let count = 0,
    entriesLeft = 20000,
    unavailable = 0,
    limited = false,
    pdfLimit = false;
  const seen = new Set<string>();
  for (const [folder, parent] of queue) {
    signal.throwIfAborted();
    if (!entriesLeft) {
      limited = true;
      break;
    }
    try {
      let directory: FileEntry | undefined;
      if (folder !== source.parent) {
        const current = await services.stat?.(folder);
        if (
          !current ||
          current.path !== folder ||
          current.kind !== 'directory' ||
          !current.directory ||
          current.hidden ||
          current.error ||
          (parent && current.identity !== parent.identity)
        ) {
          unavailable++;
          continue;
        }
        directory = current;
      }
      signal.throwIfAborted();
      observe?.(folder);
      const listing = await services.list!(folder);
      signal.throwIfAborted();
      if (listing.path !== folder) throw new Error('The folder changed.');
      if (directory) {
        const after = await services.stat?.(folder);
        signal.throwIfAborted();
        if (
          !after ||
          after.kind !== 'directory' ||
          after.path !== folder ||
          after.identity !== directory.identity ||
          after.hidden ||
          after.error
        ) {
          unavailable++;
          continue;
        }
      }
      count++;
      if (listing.entries.length > entriesLeft) limited = true;
      const entries = listing.entries
        .slice(0, entriesLeft)
        .sort((a, b) => a.name.localeCompare(b.name));
      entriesLeft -= entries.length;
      for (const file of entries) {
        if (file.path === source.path || !visibleChild(file, folder) || seen.has(file.path))
          continue;
        seen.add(file.path);
        if (file.error) {
          unavailable++;
          continue;
        }
        if (
          folders.recursive &&
          file.kind === 'directory' &&
          file.directory &&
          !queue.has(file.path)
        ) {
          if (queue.size >= 64) limited = true;
          else queue.set(file.path, file);
        }
        if (file.kind !== 'file' || file.directory) continue;
        if (bibliographyFile(file)) libraries.push(file);
        else if (manuscriptFormats.includes(file.extension.toLowerCase())) manuscripts.push(file);
        else if (file.extension.toLowerCase() === 'pdf') {
          if (pdfs.length < 1000) pdfs.push(file);
          else pdfLimit = true;
        }
      }
    } catch (error) {
      signal.throwIfAborted();
      if (folder === source.parent && !folders.extra.length) throw error;
      unavailable++;
    }
  }
  if (limited) warnings.push('Partial index. Checked up to 64 folders and 20,000 items.');
  if (unavailable) warnings.push('Could not inspect ' + plural(unavailable, 'item') + '.');
  if (pdfLimit) warnings.push('Only the first 1,000 PDF names were checked.');
  return { libraries, manuscripts, pdfs, warnings, count };
}
