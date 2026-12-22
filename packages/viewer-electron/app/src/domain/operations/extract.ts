import { tarVariants } from '@/domain/files/containers';

/** What Extract Here opens on every system, with Viewer's own readers. */
const plain = ['zip', 'tar', 'tar.gz', 'tgz'];
/** What it opens on macOS, with the bundled 7-Zip. */
const more = ['7z', 'rar', ...tarVariants, 'cpio', 'iso', 'cab'];
const ending = (formats: readonly string[]) =>
  new RegExp(`\\.(?:${formats.map((format) => format.replace('.', '\\.')).join('|')})$`, 'i');
const plainName = ending(plain);
const archiveName = ending([...plain, ...more]);
const compressedTarName = ending(['tar.gz', 'tgz', ...tarVariants]);

/** Whether Extract Here takes a file of this name. */
export const extractableArchive = (name: string, macOS: boolean): boolean =>
  (macOS ? archiveName : plainName).test(name);
/** An archive of any kind Viewer extracts somewhere. */
export const archiveFile = (name: string): boolean => archiveName.test(name);
/** A TAR has no password, compressed or not. */
export const lockableArchive = (name: string): boolean =>
  !/\.tar$/i.test(name) && !compressedTar(name);
/** A TAR inside a compressed stream: 7-Zip reads it in two steps. */
export const compressedTar = (name: string): boolean => compressedTarName.test(name);

/**
 * Whether a folder of that name can be what came out of the archive: extracting makes the folder
 * after the archive was there. One that is older is what the archive was made from, so the archive
 * may be its only backup, and nothing suggests moving it to the Trash.
 */
export const extractedFrom = (archive: { created: number }, folder: { created: number }): boolean =>
  archive.created > 0 && folder.created > archive.created;

/** The folder Extract here makes for an archive: "Photos" for Photos.zip, "backup" for
 * backup.tar.gz. Folder insights look for the same name to tell an archive already extracted. */
export const extractedFolderName = (archive: string) =>
  archive.replace(archiveName, '') || 'Extracted archive';
