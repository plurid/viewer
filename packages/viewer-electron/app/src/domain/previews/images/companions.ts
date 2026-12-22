import type { FileEntry } from '@/domain/contracts';
import { baseName, parentPath } from '@/domain/workspaces/planes';
import { cameraRawFormats } from './rendered';

const stills = ['jpg', 'jpeg', 'heic', 'heif'];
const kind = (ext: string) =>
  stills.includes(ext)
    ? 'still'
    : cameraRawFormats.includes(ext)
      ? 'raw'
      : ext === 'mov'
        ? 'movie'
        : undefined;
const stem = (name: string) =>
  name
    .replace(/\.[^.]+$/u, '')
    .normalize('NFC')
    .toLowerCase();

export function localPhotograph(item: FileEntry) {
  return (
    item.kind === 'file' &&
    !item.hidden &&
    !item.linkTarget &&
    !item.error &&
    !!item.identity &&
    !!kind(item.extension) &&
    !!stem(item.name) &&
    item.path.startsWith('/') &&
    item.parent === parentPath(item.path) &&
    item.name === baseName(item.path)
  );
}

export function photoCompanions(photo: FileEntry, entries: readonly FileEntry[]) {
  if (!localPhotograph(photo)) return [];
  const name = stem(photo.name);
  const source = kind(photo.extension);
  const result: FileEntry[] = [];
  for (const item of entries) {
    if (
      item.parent !== photo.parent ||
      item.path === photo.path ||
      stem(item.name) !== name ||
      !localPhotograph(item)
    )
      continue;
    const target = kind(item.extension);
    if ((source === 'still') !== (target === 'still')) result.push(item);
    if (result.length >= 6) break;
  }
  return result;
}
