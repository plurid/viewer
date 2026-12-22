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
