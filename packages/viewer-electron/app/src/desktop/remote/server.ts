import type { RemoteConnections } from './connections';
import type { RemoteLane, RemotePrimitive, RemotePrimitiveReply } from './session';
import type { SFTPAttributes, SFTPStatVFS } from './sftp/codec';

export const failure = (code: string, message: string) =>
  Object.assign(new Error(message), { code });
export const codeOf = (error: unknown) => (error as { code?: unknown } | null)?.code;

export const parentOf = (file: string) => file.slice(0, file.lastIndexOf('/')) || '/';
export const nameOf = (file: string) => file.slice(file.lastIndexOf('/') + 1);
export const join = (folder: string, name: string) =>
  folder === '/' ? '/' + name : `${folder}/${name}`;

/** One connection's server, by plain paths, for the steps of a change there. */
export class Server {
  constructor(
    private remote: Pick<RemoteConnections, 'perform'>,
    readonly connection: string,
    private signal?: AbortSignal,
  ) {}

  private perform(request: RemotePrimitive, lane: RemoteLane = 'browse') {
    return this.remote.perform(this.connection, lane, request, this.signal);
  }

  private expect<Type extends RemotePrimitiveReply['type']>(
    reply: RemotePrimitiveReply,
    type: Type,
  ): Extract<RemotePrimitiveReply, { type: Type }> {
    if (reply.type !== type) {
      throw failure('VIEWER_REMOTE_PROTOCOL', 'The server answered with something else.');
    }
    return reply as Extract<RemotePrimitiveReply, { type: Type }>;
  }

  async home(): Promise<string> {
    return this.expect(await this.perform({ type: 'home' }), 'path').path;
  }

  async realpath(file: string): Promise<string> {
    return this.expect(await this.perform({ type: 'realpath', path: file }), 'path').path;
  }

  /** What the item itself is, a link included; nothing when no item has the name. */
  async lstat(file: string, lane: RemoteLane = 'browse'): Promise<SFTPAttributes | undefined> {
    try {
      return this.expect(await this.perform({ type: 'stat', path: file }, lane), 'stat').attributes;
    } catch (error) {
      if (codeOf(error) === 'ENOENT') return undefined;
      throw error;
    }
  }

  async filesystem(file: string): Promise<SFTPStatVFS> {
    return this.expect(await this.perform({ type: 'statvfs', path: file }), 'statvfs').filesystem;
  }

  async mkdir(file: string, permissions: number): Promise<void> {
    await this.perform({ type: 'mkdir', path: file, permissions });
  }

  /** A new file only the account can read, flushed by the server before it is closed. */
  async create(file: string, text: string): Promise<void> {
    await this.perform({
      type: 'write',
      path: file,
      bytes: new TextEncoder().encode(text),
      permissions: 0o600,
      sync: true,
    });
  }

  async rename(from: string, to: string): Promise<void> {
    await this.perform({ type: 'rename', path: from, to });
  }

  async list(folder: string, lane: RemoteLane = 'browse') {
    return this.expect(await this.perform({ type: 'list', path: folder }, lane), 'list');
  }

  async target(file: string): Promise<string | undefined> {
    return this.expect(await this.perform({ type: 'readlink', path: file }, 'walk'), 'link').target;
  }

  async text(file: string, bytes: number): Promise<string> {
    const reply = await this.perform({ type: 'read', path: file, offset: 0n, length: bytes });
    return new TextDecoder('utf-8').decode(this.expect(reply, 'read').bytes);
  }
}
