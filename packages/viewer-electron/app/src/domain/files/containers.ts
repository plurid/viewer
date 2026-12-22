/** ZIP files under other names: Java, Android, iOS, Python, NuGet, VS Code and Firefox packages,
 * Google Earth places and comic books. The reader knows a ZIP by its bytes. */
export const zipContainers = [
  'jar',
  'war',
  'ear',
  'apk',
  'aab',
  'ipa',
  'whl',
  'nupkg',
  'vsix',
  'xpi',
  'kmz',
  'cbz',
];

/** A gzip file that is not a TAR archive holds one file, named by its own name without `.gz`. */
export function gzipMember(name: string): string | undefined {
  const member = /^(.+)\.gz$/i.exec(name)?.[1];
  return member && !/\.tar$/i.test(member) ? member : undefined;
}

export interface GzipLimits {
  compressed: number;
  expanded: number;
}
/** A preview expands at most 8 MB; a larger compressed file cannot fit, whatever it records. */
export const gzipLimits: GzipLimits = {
  compressed: 16 * 1024 * 1024,
  expanded: 8_000_000,
};

export const packedFormats = [
  '7z',
  'rar',
  'cpio',
  'xar',
  'ar',
  'iso',
  'pkg',
  'deb',
  'cab',
  'cbr',
  'cb7',
];
export const tarVariants = [
  'tar.xz',
  'txz',
  'tar.bz2',
  'tbz',
  'tbz2',
  'tar.zst',
  'tar.zstd',
  'tzst',
];
export const compressedFormats = ['gz', 'xz', 'bz2', 'zst', 'zstd'];

export function packedArchive(name: string) {
  return (
    name.includes('.') &&
    packedFormats.includes(name.slice(name.lastIndexOf('.') + 1).toLowerCase())
  );
}
export type StreamCompression = 'gz' | 'xz' | 'bz2' | 'zst';
export function streamCompression(name: string): StreamCompression | undefined {
  const suffix = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase();
  switch (suffix) {
    case 'gz':
      return 'gz';
    case 'txz':
    case 'xz':
      return 'xz';
    case 'tbz':
    case 'tbz2':
    case 'bz2':
      return 'bz2';
    case 'tzst':
    case 'zst':
    case 'zstd':
      return 'zst';
    default:
      return undefined;
  }
}
export function compressedMember(name: string) {
  const member = /^(.+)\.(?:gz|xz|bz2|zst|zstd)$/i.exec(name)?.[1];
  return member && !/\.tar$/i.test(member) ? member : undefined;
}
