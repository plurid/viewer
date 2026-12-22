/** How a disk image made from a folder is written. */
import { tr } from '@/domain/language/text';
export const diskImageFormats = ['compressed', 'writable'] as const;
export type DiskImageFormat = (typeof diskImageFormats)[number];

export const diskImageExtension = '.dmg';

/** The formats as the dialog names them, and what each is for in one line. */
export const diskImageFormatLabels: Readonly<Record<DiskImageFormat, string>> = {
  compressed: tr('Compressed, read-only'),
  writable: tr('Writable'),
};
export const diskImageFormatNotes: Readonly<Record<DiskImageFormat, string>> = {
  compressed: tr('For sending: smaller, and its files cannot be changed.'),
  writable: tr('Its files can be changed. It has the room they take now and little more.'),
};

const hasExtension = (name: string) => name.toLowerCase().endsWith(diskImageExtension);

/** A typed image name as a file name: `.dmg` is added when the person left it out. */
export function diskImageFileName(name: string): string {
  const trimmed = name.trim();
  return !trimmed || hasExtension(trimmed) ? trimmed : trimmed + diskImageExtension;
}

/** The name the dialog starts with: the folder's own name, as a `.dmg`. */
export function diskImageNameFor(folder: string): string {
  return folder + diskImageExtension;
}

/**
 * The name of the volume an image shows when it is opened: the image's own name without `.dmg`.
 * A name that is nothing but the extension keeps a plain one.
 */
export function diskImageVolumeName(file: string): string {
  const stem = hasExtension(file) ? file.slice(0, -diskImageExtension.length) : file;
  return stem.trim() || tr('Disk Image');
}
