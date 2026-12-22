import { fileFamily } from './entries';
import { remembersFolder } from './folder-visits';

/** How many files Viewer remembers, and how many of them a sidebar shows. */
export const maximumRecentFiles = 50;
export const sidebarRecentFiles = 8;

/** A file on this Mac outside the Trash: a server's file, and one thrown away, are not kept. */
export const remembersFile = remembersFolder;

/** The list with a file just opened or saved at its top. */
export function withRecentFile(files: readonly string[], path: string): string[] {
  return [path, ...files.filter((file) => file !== path)].slice(0, maximumRecentFiles);
}

const pictures = /^(?:jpe?g|png|gif|webp|avif|heic|heif|tiff?|bmp|svg|ico|icns|psd)$/;
const films = /^(?:mp4|m4v|mov|webm|mkv|avi|mpe?g|ogv)$/;
const sounds = /^(?:mp3|m4a|wav|flac|ogg|oga|opus|aac)$/;

/** The family of icon a remembered file shows. Its name alone decides: the file is not read. */
export function recentFileFamily(name: string): string {
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  const mime = pictures.test(extension)
    ? 'image/*'
    : films.test(extension)
      ? 'video/*'
      : sounds.test(extension)
        ? 'audio/*'
        : '';
  return fileFamily({ extension, mime, directory: false });
}
