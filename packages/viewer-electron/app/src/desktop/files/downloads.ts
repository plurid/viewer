import path from 'node:path';
import { FileCoordination } from './file-coordination';
import { assertLocalPath } from './local-path';
import { fileVisibility } from './visibility';
import { downloadLimit } from '@/domain/files/downloads';
import { Slots } from '@/desktop/previews/slots';

/** Large files on a slow connection: far longer than any other reader waits for a provider. */
const patience = 6 * 60 * 60 * 1000;

/**
 * Download Now. A coordinated read is how macOS asks iCloud, Dropbox or any other provider for an
 * item's contents, and it returns when they are on this Mac. Nothing else in Viewer that only shows
 * a folder reads such a file: previews, thumbnails and the search index leave it where it is.
 */
export class Downloads {
  private running = new Map<string, AbortController>();
  private slots = new Slots(4);
  constructor(
    private access: (files: readonly string[]) => Promise<void>,
    private coordination: Pick<FileCoordination, 'run' | 'close'> = new FileCoordination(
      undefined,
      patience,
    ),
    private visibility = fileVisibility,
  ) {}
  /** Resolves when every file is on this Mac; the first failure is thrown once all have settled. */
  async download(owner: number, requestID: string, files: readonly string[]): Promise<void> {
    files.forEach(assertLocalPath);
    if (files.length > downloadLimit)
      throw new Error(`Select ${downloadLimit} items or fewer to download at once.`);
    const key = `${owner}:${requestID}`;
    if (this.running.has(key)) throw new Error('This download is already running.');
    const abort = new AbortController();
    this.running.set(key, abort);
    try {
      await this.access(files);
      const results = await Promise.allSettled(
        files.map((file) => this.slots.run(() => this.fetch(file, abort.signal))),
      );
      abort.signal.throwIfAborted();
      const failed = results.find((result) => result.status === 'rejected');
      if (failed) throw failed.reason;
    } finally {
      this.running.delete(key);
    }
  }
  private async fetch(file: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    await this.coordination.run(
      [{ path: file, mode: 'read', stream: true }],
      async () => {},
      signal,
    );
    if ((await this.visibility.fileFlags(file)).notDownloaded)
      throw new Error(
        `“${path.basename(file)}” was not downloaded. Check your connection, then try again.`,
      );
  }
  cancel(owner: number, requestID: string): void {
    this.running
      .get(`${owner}:${requestID}`)
      ?.abort(new Error('Viewer stopped waiting for the download.'));
  }
  /** Stops waiting for what a closed window asked for, or for everything. */
  release(owner?: number): void {
    for (const [key, abort] of this.running)
      if (owner === undefined || key.startsWith(`${owner}:`))
        abort.abort(new Error('Viewer stopped waiting for the download.'));
  }
  async close(): Promise<void> {
    this.release();
    await this.coordination.close();
  }
}
