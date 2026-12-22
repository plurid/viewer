import { tr } from '@/domain/language/text';
/** A preview's answer for a file whose contents are with iCloud or another provider. */
export const notDownloadedCode = 'FILE_NOT_DOWNLOADED';
/** The most items one Download Now asks for. */
export const downloadLimit = 500;

/** Reading the file would download it, and only Download Now, or opening it in an app, may. */
export class NotDownloaded extends Error {
  readonly code = notDownloadedCode;
  constructor(name: string) {
    super(tr('“{name}” is not downloaded to this Mac. Choose Download Now to read it.', { name }));
  }
}
