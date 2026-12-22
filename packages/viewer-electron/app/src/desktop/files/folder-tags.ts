import type { FileEntry } from '@/domain/contracts';
import { finderTags } from '@/domain/files/information';
import type { FileTag } from '@/domain/files/information';
import { macFiles } from '@/desktop/native/macos-files';
import type { MacFiles } from '@/desktop/native/macos-files';

export interface FolderTags {
  /** The tags of a folder's tagged items, by item name. Empty where tags cannot be read. */
  read(folder: string): Promise<ReadonlyMap<string, FileTag[]>>;
}

/**
 * Finder's tags for a folder listing, read in one native call beside the listing's own work. A
 * listing never fails for its tags: a folder on a server, a volume without them or a helper built
 * before this call lists as it always did, with no tags.
 */
export function createFolderTags(binding: () => Pick<MacFiles, 'folderTags'>): FolderTags {
  return {
    read: async (folder) => {
      const tags = new Map<string, FileTag[]>();
      if (process.platform !== 'darwin') return tags;
      try {
        for (const item of (await binding().folderTags?.(folder)) ?? []) {
          const [name, ...stored] = item;
          const found = name ? finderTags(stored) : [];
          if (name && found.length) tags.set(name, found);
        }
      } catch {
        tags.clear();
      }
      return tags;
    },
  };
}
export const folderTags = createFolderTags(macFiles);

/** Folders whose tags one tagger keeps: a walk goes folder by folder, so a few are enough. */
const keptFolders = 64;

/**
 * Gives items from many folders their Finder tags, as a folder's own listing has them: search
 * results, a collection's files. Each folder is read once and then remembered.
 */
export function itemTagger(
  tags: FolderTags = folderTags,
): (item: Pick<FileEntry, 'name' | 'parent' | 'tags'>) => Promise<void> {
  const folders = new Map<string, ReturnType<FolderTags['read']>>();
  return async (item) => {
    let read = folders.get(item.parent);
    if (!read) {
      read = tags.read(item.parent);
      folders.set(item.parent, read);
      if (folders.size > keptFolders) folders.delete(folders.keys().next().value!);
    }
    const found = (await read).get(item.name);
    if (found) item.tags = found;
  };
}
