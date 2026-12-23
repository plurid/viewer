import path from 'node:path';
import { readdir, realpath } from 'node:fs/promises';
import { macFiles } from '@/desktop/native/macos-files';
import type { MacFiles } from '@/desktop/native/macos-files';

/** What macOS says of an item in its flags, which no other reading of a folder tells. */
export interface ItemFlags {
  hidden: boolean;
  /** Its contents are with iCloud or another provider: reading them would download it. */
  notDownloaded: boolean;
}
/** The same for a folder's items, as the names that have each flag. */
export interface FolderFlags {
  hidden: readonly string[];
  notDownloaded: readonly string[];
  /** Given an icon of their own in Finder. Absent from a helper built before it was read. */
  customIcon?: readonly string[];
}
export interface FileVisibility {
  folderFlags(folder: string): Promise<FolderFlags>;
  fileFlags(file: string): Promise<ItemFlags>;
}
export const noFolderFlags: FolderFlags = { hidden: [], notDownloaded: [] };
export const noItemFlags: ItemFlags = { hidden: false, notDownloaded: false };

/** Older development helpers keep the dot rule until the owner rebuilds the native helper. */
export function createFileVisibility(
  binding: () => Pick<MacFiles, 'folderFlags' | 'fileFlags'>,
): FileVisibility {
  return {
    folderFlags: async (folder) => {
      try {
        return process.platform === 'darwin'
          ? ((await binding().folderFlags?.(folder)) ?? noFolderFlags)
          : noFolderFlags;
      } catch {
        return noFolderFlags;
      }
    },
    fileFlags: async (file) => {
      try {
        return process.platform === 'darwin'
          ? ((await binding().fileFlags?.(file)) ?? noItemFlags)
          : noItemFlags;
      } catch {
        return noItemFlags;
      }
    },
  };
}
export const fileVisibility = createFileVisibility(macFiles);

/**
 * For a hidden test run: the files of the folder `VIEWER_TEST_NOT_DOWNLOADED` names read as not
 * downloaded. Only a file provider can make a real one, so the review has no other way to show it.
 */
const pretended =
  process.env.VIEWER_BACKGROUND_TEST === '1' ? process.env.VIEWER_TEST_NOT_DOWNLOADED : undefined;
if (pretended) {
  const { folderFlags, fileFlags } = fileVisibility;
  const inside = async (folder: string) =>
    (await realpath(folder)) === (await realpath(pretended).catch(() => ''));
  fileVisibility.folderFlags = async (folder) => {
    const flags = await folderFlags(folder);
    return (await inside(folder)) ? { ...flags, notDownloaded: await readdir(folder) } : flags;
  };
  fileVisibility.fileFlags = async (file) => {
    const flags = await fileFlags(file);
    return (await inside(path.dirname(file))) ? { ...flags, notDownloaded: true } : flags;
  };
}
