/** The archives Viewer makes. */
export const archiveFormats = ['zip', '7z', 'tar.gz'] as const;
export type ArchiveFormat = (typeof archiveFormats)[number];

export const archiveFormatLabels = {
  zip: 'ZIP',
  '7z': '7-Zip',
  'tar.gz': 'TAR',
} as const satisfies Record<ArchiveFormat, string>;

export const archiveFormatNotes = {
  zip: 'Opens on every computer.',
  '7z': 'Usually the smallest. Windows 11 and most archive apps open it; Finder does not.',
  'tar.gz': 'Compressed with gzip, for Linux and servers. It has no password.',
} as const satisfies Record<ArchiveFormat, string>;

/** What the archive's name ends in. */
export const archiveExtension = (format: ArchiveFormat): string => '.' + format;

/** The name typed, with the format's ending in place of another format's; nothing for no name. */
export function archiveFileName(typed: string, format: ArchiveFormat): string | undefined {
  const base = typed.trim().replace(/\.(?:zip|7z|tar\.gz|tgz|tar)$/i, '');
  return base && base !== '.' ? base + archiveExtension(format) : undefined;
}

/** The longest password a dialog takes. */
export const archivePasswordLimit = 256;

/** Why a password can't be used for a new archive, or nothing when it can. */
export function archivePasswordProblem(
  password: string,
  format: ArchiveFormat,
): string | undefined {
  if (format === 'tar.gz') return 'A TAR archive has no password. Choose ZIP or 7-Zip.';
  if (/[\x00-\x1f\x7f]/.test(password)) return 'The password can’t hold line breaks or tabs.';
  // other apps read a ZIP password's bytes each in their own way
  if (format === 'zip' && /[^\x20-\x7e]/.test(password))
    return 'A ZIP password can only have unaccented letters, digits and signs. 7-Zip takes any.';
  return undefined;
}

/** An archive that needs its password, or was given another: the dialog asks again. */
export const archiveLockedMessage =
  'This archive is protected by a password. Choose Extract Here and enter it.';
export const archiveWrongPasswordMessage = 'That password doesn’t open this archive.';
