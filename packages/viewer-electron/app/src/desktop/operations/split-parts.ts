import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { lstat } from '@/desktop/files/stats';
import { isSplitArchive } from '@/desktop/previews/archives';
import { splitArchiveMessage } from '@/domain/files/archive-limits';
import { splitArchive } from '@/domain/files/split-archives';
import type { ArchiveFiles } from './seven-zip';

/**
 * What 7-Zip opens for the archive at `file`: the file itself, or, for any part of a split
 * archive, its first part and the parts beside it. A part that is missing is named.
 */
export async function archiveFiles(
  file: string,
  access: (files: readonly string[]) => Promise<void>,
): Promise<ArchiveFiles> {
  if (!(await isSplitArchive(file))) return { first: file };
  const folder = path.dirname(file);
  const found = splitArchive(path.basename(file), await readdir(folder));
  if (!found) throw new Error(splitArchiveMessage);
  if (found.missing)
    throw new Error(
      `“${found.missing}” is missing. A split archive opens when all its parts are in one folder. Nothing was extracted.`,
    );
  const parts = found.parts.map((name) => path.join(folder, name));
  await access(parts);
  for (const part of parts)
    if (!(await lstat(part)).isFile())
      throw new Error(
        `“${path.basename(part)}” is a link or a special file, not a part of the archive. Nothing was extracted.`,
      );
  return { first: path.join(folder, found.first), parts };
}
