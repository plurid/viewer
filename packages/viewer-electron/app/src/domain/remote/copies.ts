/**
 * The readers that read a server file from a copy on this Mac (ADR 0023), by preview module: each
 * opens the file itself, in Viewer's own process or preview worker, or hands its descriptor to a
 * decoder of Viewer's, and none writes beside it or reads another file next to it. A file held in
 * memory is no file to them, so a file of theirs is copied at any size up to
 * `previewCacheFileBytes`.
 */
export const serverCopyReaders: ReadonlySet<string> = new Set([
  'archive',
  'compressed',
  'sqlite',
  'office',
  'rendered-image',
  'postscript',
]);

/**
 * Text, code and data: read whole up to `previewMemoryFileBytes`, and a larger file from a copy, of
 * which the reader shows the beginning, as it does of a large file on this Mac.
 */
export const serverCopiedWhenLarge: ReadonlySet<string> = new Set(['text']);

/**
 * Readers that ask for a copy only when the person asks for what needs one: the compatibility copy
 * of a video or sound the player cannot play is made from a file.
 */
export const serverCopiedOnRequest: ReadonlySet<string> = new Set(['media']);

/**
 * The extensions a copy keeps, and the only ones: the archive readers know 7-Zip, RAR and the other
 * packed formats, and a compressed stream, by the file's name. A ZIP is known by its bytes, and
 * every other reader is told the format, so any other copy is named by random digits alone.
 */
export const copyExtensions: readonly string[] = Object.freeze([
  '7z',
  'ar',
  'bz2',
  'cab',
  'cb7',
  'cbr',
  'cpio',
  'deb',
  'gz',
  'iso',
  'pkg',
  'rar',
  'tar',
  'tar.bz2',
  'tar.gz',
  'tar.xz',
  'tar.zst',
  'tar.zstd',
  'tbz',
  'tbz2',
  'tgz',
  'txz',
  'tzst',
  'xar',
  'xz',
  'zst',
  'zstd',
]);

/** The extension a copy of the file `name` keeps: the longest of `copyExtensions` it ends with. */
export function copyExtension(name: string): string | undefined {
  const lower = name.toLowerCase();
  return copyExtensions
    .filter((extension) => lower.length > extension.length + 1 && lower.endsWith('.' + extension))
    .sort((a, b) => b.length - a.length)[0];
}

/** A copy's name: 32 random hexadecimal digits, then one of `copyExtensions` or nothing. */
const copyName = new RegExp(
  `^[0-9a-f]{32}(?:\\.(?:${copyExtensions.map((extension) => extension.replace('.', '\\.')).join('|')}))?$`,
);

/** Whether `name` is one the cache gives its copies; nothing else in its folder is ever touched. */
export const isCopyName = (name: string): boolean => copyName.test(name);
