import { contentHash } from './content-hash';
import { entry } from './filesystem';
import { assertLocalPath } from './local-path';

/** The most files read for a checksum at a time, over all windows. */
const runningLimit = 4;

/** SHA-256 checksums a window asked for; each can be stopped, as a large file takes a while. */
export class Checksums {
  private running = new Map<string, AbortController>();
  constructor(private access: (files: readonly string[]) => Promise<void>) {}
  /** The file's SHA-256 in hexadecimal. One that is only in iCloud is downloaded to be read. */
  async sha256(owner: number, requestID: string, file: string): Promise<string> {
    assertLocalPath(file);
    const key = this.key(owner, requestID);
    if (this.running.has(key)) throw new Error('This checksum is already being calculated.');
    if (this.running.size >= runningLimit)
      throw new Error('Wait for the other checksums to finish, then try again.');
    const abort = new AbortController();
    this.running.set(key, abort);
    try {
      await this.access([file]);
      const item = await entry(file);
      if (item.kind !== 'file') throw new Error('Only a file has a checksum.');
      return await contentHash(item, this.access, abort.signal);
    } finally {
      this.running.delete(key);
    }
  }
  cancel(owner: number, requestID: string): void {
    this.running.get(this.key(owner, requestID))?.abort(new Error('The checksum was canceled.'));
  }
  /** Stops what a closed window asked for, or everything. */
  release(owner?: number): void {
    for (const [key, abort] of this.running)
      if (owner === undefined || key.startsWith(`${owner}:`)) abort.abort();
  }
  private key(owner: number, requestID: string): string {
    return `${owner}:${requestID}`;
  }
}
