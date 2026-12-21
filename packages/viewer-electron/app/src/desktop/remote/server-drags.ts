import { serverClipboardProblems } from '../../domain/remote/clipboard';
import { remoteLimits } from '../../domain/remote/limits';
import { parseRemoteLocation } from '../../domain/remote/location';

const refused = (message: string) =>
  Object.assign(new Error(message), { code: 'VIEWER_REMOTE_TRANSFER_REFUSED' });

/**
 * The drag of server items going on, held in the main process under the opaque token its window
 * made. The drag itself carries the token and the server's ID, never the items, so a drop in
 * another window of the person's finds them here whether or not a drag's own data reaches that
 * window intact. One drag at a time, as the system has: a new one replaces it. It is held for
 * `dragTokenMs`, and for `dragAfterEndMs` once its window says it ended, as a drop in another
 * window can arrive after that; a drop takes it, so a token drops once.
 */
export class ServerDrags {
  private held?: { token: string; sources: string[]; until: number };
  constructor(private now: () => number = Date.now) {}
  start(token: string, sources: readonly string[]): void {
    const connections = new Set(sources.map((source) => parseRemoteLocation(source).connectionID));
    if (connections.size !== 1) throw refused(serverClipboardProblems.servers);
    this.held = { token, sources: [...sources], until: this.now() + remoteLimits.dragTokenMs };
  }
  end(token: string): void {
    const held = this.held;
    if (held?.token !== token) return;
    held.until = Math.min(held.until, this.now() + remoteLimits.dragAfterEndMs);
  }
  /** The items a drag holds, taken for its drop; refused once it has ended or dropped. */
  take(token: string): string[] {
    const held = this.held;
    if (!held || held.token !== token || this.now() > held.until) {
      if (held && this.now() > held.until) this.held = undefined;
      throw refused(serverClipboardProblems.dragEnded);
    }
    this.held = undefined;
    return held.sources;
  }
}
