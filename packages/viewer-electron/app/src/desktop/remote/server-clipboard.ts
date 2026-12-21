import { serverClipboardProblems } from '../../domain/remote/clipboard';
import type { RemoteDisplayConnection } from '../../domain/remote/location';
import { displayLocation, parseRemoteLocation } from '../../domain/remote/location';

/** What the server clipboard needs of the system pasteboard and the saved servers. */
export interface ServerClipboardPorts {
  /** Puts text on the system pasteboard in place of what it held, files and pictures included. */
  writeText(text: string): Promise<void>;
  /** The system pasteboard's change count, where the system keeps one: macOS does. */
  version(): number | undefined;
  /** The system pasteboard's text, read where it keeps no change count. */
  readText(): Promise<string>;
  /** How a saved server is written in an address, as Copy Server Path writes it; none if unsaved. */
  connection(id: string): RemoteDisplayConnection | undefined;
}

const refused = (message: string) =>
  Object.assign(new Error(message), { code: 'VIEWER_REMOTE_TRANSFER_REFUSED' });

/**
 * Items the person copied on a server, held in the main process for every window of theirs. The
 * system pasteboard is given the items' server addresses as text, as Copy Server Path writes them,
 * never a file of this Mac or a file URL: other apps paste the address, and whatever is copied
 * next, in Viewer or another app, changes the pasteboard and ends what is held here. No IPC route
 * reads it for an agent.
 */
export class ServerClipboard {
  private held: { sources: string[]; text: string; version?: number } | null = null;
  constructor(private ports: ServerClipboardPorts) {}
  /** Holds items of one saved server for a later paste. */
  async copy(sources: readonly string[]): Promise<void> {
    const connections = new Set(sources.map((source) => parseRemoteLocation(source).connectionID));
    if (connections.size !== 1) throw refused(serverClipboardProblems.servers);
    const connection = this.ports.connection([...connections][0]!);
    if (!connection) throw refused(serverClipboardProblems.unsaved);
    const text = sources.map((source) => displayLocation(source, connection)).join('\n');
    this.held = null;
    await this.ports.writeText(text);
    this.held = { sources: [...sources], text, version: this.ports.version() };
  }
  /** What is held, while nothing else has been copied since; null once something has. */
  async current(): Promise<string[] | null> {
    const held = this.held;
    if (!held) return null;
    const version = this.ports.version();
    const still =
      version !== undefined && held.version !== undefined
        ? version === held.version
        : (await this.ports.readText()) === held.text;
    if (!still) {
      if (this.held === held) this.held = null;
      return null;
    }
    return [...held.sources];
  }
  /** Ends what is held: its items were moved, so a later paste would find none of them. */
  forget(): void {
    this.held = null;
  }
}
