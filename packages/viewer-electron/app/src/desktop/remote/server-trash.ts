import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { remoteLimits } from '../../domain/remote/limits';
import { parseRemoteLocation, remotePath } from '../../domain/remote/location';
import { isProtectedRemotePath } from '../../domain/remote/protected';
import {
  holdsServerTrash,
  parseTrashInfo,
  proofMatches,
  safeTrashFolder,
  serverItemKind,
  serverTrashMode,
  serverTrashOrphan,
  serverTrashPlaces,
  serverTrashProblems,
  serverTrashRefusal,
  trashInfo,
  trashInfoBytes,
  trashInfoSuffix,
  trashListShown,
  trashName,
} from '../../domain/remote/trash';
import type {
  ServerTrashItem,
  ServerTrashListing,
  ServerTrashPlace,
  ServerTrashReceipt,
  TrashProof,
  TrashProofEntry,
} from '../../domain/remote/trash';
import type { RemoteConnections } from './connections';
import type { RemoteLane, RemotePrimitive, RemotePrimitiveReply } from './session';
import type { SFTPAttributes, SFTPStatVFS } from './sftp/codec';

export interface ServerTrashOptions {
  remote: Pick<RemoteConnections, 'perform'>;
  /** The folder of Viewer's own data that holds the record of moves. */
  dataPath: string;
  now?: () => Date;
  id?: () => string;
}

const failure = (code: string, message: string) => Object.assign(new Error(message), { code });
const codeOf = (error: unknown) => (error as { code?: unknown } | null)?.code;
const reasonOf = (error: unknown) => {
  const text = error instanceof Error ? error.message.trim() : '';
  if (!text) return 'The server gave no reason.';
  return /[.!?]$/.test(text) ? text : text + '.';
};

const parentOf = (file: string) => file.slice(0, file.lastIndexOf('/')) || '/';
const nameOf = (file: string) => file.slice(file.lastIndexOf('/') + 1);
const join = (folder: string, name: string) => (folder === '/' ? '/' + name : `${folder}/${name}`);

/** SFTP statvfs flag: the filesystem is mounted read-only. */
const readOnlyFlag = 1n;

type LogRecord =
  | { type: 'intent'; id: string; connection: string; source: string; root: string; at: number }
  | { type: 'receipt'; receipt: ServerTrashReceipt }
  | { type: 'failed'; id: string; reason: string; info?: string; at: number }
  | { type: 'restored'; id: string; at: number };

/** One connection's server, by plain paths, for the steps below. */
class Server {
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

  async mkdir(file: string): Promise<void> {
    await this.perform({ type: 'mkdir', path: file, permissions: serverTrashMode });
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

/**
 * Removal on a server: an item is renamed into the Trash of the person's account there, beside a
 * record of where it was, and can be renamed back. There is no other removal: when no Trash on the
 * item's own disk can be used safely, the item stays where it is and the person reads why.
 */
export class ServerTrash {
  private file: string;
  private receipts = new Map<string, ServerTrashReceipt>();
  private loaded: Promise<void> | undefined;
  private turns = new Map<string, Promise<unknown>>();
  private now: () => Date;
  private id: () => string;

  constructor(private options: ServerTrashOptions) {
    this.file = path.join(options.dataPath, 'server-trash-v1.jsonl');
    this.now = options.now ?? (() => new Date());
    this.id = options.id ?? randomUUID;
  }

  /** The record of earlier moves, read once: a move that was not put back can still be undone. */
  private load(): Promise<void> {
    return (this.loaded ??= (async () => {
      let text = '';
      try {
        text = await readFile(this.file, 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      for (const line of text.split('\n')) {
        let record: LogRecord;
        try {
          record = JSON.parse(line) as LogRecord;
        } catch {
          // a line cut short by a crash says nothing
          continue;
        }
        if (record?.type === 'receipt' && record.receipt?.id) {
          this.receipts.set(record.receipt.id, record.receipt);
        } else if (record?.type === 'restored') {
          this.receipts.delete(record.id);
        }
      }
    })());
  }

  /** Appends one line and has it on disk before the next step on the server. */
  private async record(record: LogRecord): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const handle = await open(this.file, 'a', 0o600);
    try {
      await handle.write(JSON.stringify(record) + '\n');
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  /** One change at a time on a server, so two moves never choose the same name in its Trash. */
  private turn<Result>(connection: string, work: () => Promise<Result>): Promise<Result> {
    const previous = this.turns.get(connection) ?? Promise.resolve();
    const next = previous.then(work, work);
    const settled = next.catch(() => {});
    this.turns.set(connection, settled);
    void settled.then(() => {
      if (this.turns.get(connection) === settled) this.turns.delete(connection);
    });
    return next;
  }

  /** What the server says the item and everything in it are, up to the proof's limit. */
  private async proof(server: Server, root: string, own: SFTPAttributes): Promise<TrashProof> {
    const entries: TrashProofEntry[] = [];
    let complete = true;
    const pending: { file: string; relative: string; attributes: SFTPAttributes }[] = [
      { file: root, relative: '', attributes: own },
    ];
    while (pending.length) {
      const { file, relative, attributes } = pending.pop()!;
      if (entries.length >= remoteLimits.proofEntries) {
        complete = false;
        break;
      }
      const kind = serverItemKind(attributes.permissions) ?? 'other';
      const entry: TrashProofEntry = {
        path: relative,
        kind,
        ...(attributes.permissions === undefined ? {} : { permissions: attributes.permissions }),
        ...(attributes.mtime === undefined ? {} : { mtime: attributes.mtime }),
      };
      if (kind === 'file' && attributes.size !== undefined) entry.size = String(attributes.size);
      if (kind === 'link') {
        const target = await server.target(file);
        if (target !== undefined) entry.target = target;
      }
      entries.push(entry);
      if (kind !== 'directory') continue;
      const listing = await server.list(file, 'walk');
      // a name Viewer cannot address still moves with its folder, unchecked
      if (listing.truncated) complete = false;
      const named = [];
      for (const item of listing.entries) {
        if (item.kind === 'entry') named.push(item);
        else if (item.kind === 'error') complete = false;
      }
      named.sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
      for (const item of named) {
        pending.push({
          file: join(file, item.name),
          relative: relative ? `${relative}/${item.name}` : item.name,
          attributes: item.attrs,
        });
      }
    }
    entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return { entries, complete };
  }

  /** Whether a Trash folder is there and safe, making it when it is missing. */
  private async folder(
    server: Server,
    folder: string,
    account: number | undefined,
    root: boolean,
    make: boolean,
  ): Promise<'safe' | 'unsafe' | 'missing'> {
    let facts = await server.lstat(folder);
    if (!facts && make) {
      try {
        await server.mkdir(folder);
      } catch (error) {
        // another program may have made it meanwhile: what is there now decides
        if (!(await server.lstat(folder))) throw error;
      }
      facts = await server.lstat(folder);
    }
    if (!facts) return 'missing';
    return safeTrashFolder(facts, account, root) ? 'safe' : 'unsafe';
  }

  /** Whether one of the server's Trash places can be used as it is, or after making its folders. */
  private async place(
    server: Server,
    place: ServerTrashPlace,
    home: string,
    account: number | undefined,
    make: boolean,
  ): Promise<'safe' | 'unsafe' | 'missing'> {
    if (place.parent !== home) {
      // the folders between the home and the Trash: real folders of the account's own
      const parent = await server.lstat(place.parent);
      if (!parent) return 'missing';
      if (!safeTrashFolder(parent, account, false)) return 'unsafe';
      if ((await server.realpath(place.parent)) !== place.parent) return 'unsafe';
    }
    for (const [folder, root] of [
      [place.root, true],
      [place.files, false],
      [place.info, false],
    ] as const) {
      const state = await this.folder(server, folder, account, root, make);
      if (state !== 'safe') return state;
    }
    return 'safe';
  }

  /** The Trash an item may be moved to: safe, and on the item's own disk. */
  private async usable(
    server: Server,
    home: string,
    account: number | undefined,
    itemParent: string,
    name: string,
  ): Promise<ServerTrashPlace> {
    const refuse = (reason: string) =>
      failure('VIEWER_REMOTE_TRASH_REFUSED', serverTrashRefusal(name, reason));
    let item: SFTPStatVFS;
    try {
      item = await server.filesystem(itemParent);
    } catch (error) {
      if (codeOf(error) === 'ENOTSUP') throw refuse(serverTrashProblems.unknownDisk);
      throw error;
    }
    /** Why an item on the item's disk cannot go to a Trash at this folder, if it cannot. */
    const disk = async (folder: string): Promise<string | undefined> => {
      const trash = await server.filesystem(folder);
      if (item.filesystemID === 0n && trash.filesystemID === 0n) {
        return serverTrashProblems.unknownDisk;
      }
      if (item.filesystemID !== trash.filesystemID) return serverTrashProblems.otherDisk;
      if (trash.flags & readOnlyFlag) return serverTrashProblems.readOnly;
      if (trash.availableBlocks === 0n) return serverTrashProblems.full;
      return undefined;
    };
    let first: string | undefined;
    for (const place of serverTrashPlaces(home)) {
      // judged where the Trash is, or where it would be made: no folder is made for a move
      // that cannot happen
      let where: string | undefined;
      for (const folder of [place.files, place.root, place.parent]) {
        if (await server.lstat(folder)) {
          where = folder;
          break;
        }
      }
      if (!where) continue;
      const before = await disk(where);
      if (before) {
        first ??= before;
        continue;
      }
      let state: 'safe' | 'unsafe' | 'missing';
      try {
        state = await this.place(server, place, home, account, true);
      } catch (error) {
        if (codeOf(error) === 'VIEWER_REMOTE_DISCONNECTED') throw error;
        first ??= `The server would not make a Trash folder: ${reasonOf(error)}`;
        continue;
      }
      if (state === 'missing') continue;
      if (state === 'unsafe') {
        first ??= serverTrashProblems.unsafe;
        continue;
      }
      // decided where the item will be, now that the folder is known to be a real one
      const after = await disk(place.files);
      if (after) {
        first ??= after;
        continue;
      }
      return place;
    }
    throw refuse(first ?? serverTrashProblems.unsafe);
  }

  /**
   * Moves one item of a server folder to the Trash of the account there. The item is named by its
   * own place: a link is moved, not what it points to.
   */
  trash(location: string, signal?: AbortSignal): Promise<ServerTrashReceipt> {
    const parsed = parseRemoteLocation(location);
    return this.turn(parsed.connectionID, async () => {
      await this.load();
      const server = new Server(this.options.remote, parsed.connectionID, signal);
      const name = nameOf(parsed.path);
      const refuse = (reason: string) =>
        failure('VIEWER_REMOTE_TRASH_REFUSED', serverTrashRefusal(name || '/', reason));
      if (!name) throw refuse(serverTrashProblems.protected);
      const home = await server.home();
      const folder = await server.realpath(parentOf(parsed.path));
      const source = join(folder, name);
      if (isProtectedRemotePath(source, home)) throw refuse(serverTrashProblems.protected);
      if (holdsServerTrash(source, home)) throw refuse(serverTrashProblems.holdsTrash);
      const own = await server.lstat(source);
      if (!own) throw failure('ENOENT', `“${name}” is no longer in its folder on the server.`);
      const account = (await server.lstat(home))?.uid;
      const place = await this.usable(server, home, account, folder, name);
      const proof = await this.proof(server, source, own);
      const id = this.id();
      const at = this.now();
      await this.record({
        type: 'intent',
        id,
        connection: parsed.connectionID,
        source,
        root: place.root,
        at: at.getTime(),
      });
      let destination: string | undefined;
      let info: string | undefined;
      for (let attempt = 0; attempt < remoteLimits.trashInfoAttempts && !info; attempt++) {
        const taken = trashName(name, attempt);
        const candidate = join(place.files, taken);
        const record = join(place.info, taken + trashInfoSuffix);
        if (await server.lstat(candidate)) continue;
        try {
          // exclusive: the record's name is what reserves the item's name in the Trash
          await server.create(record, trashInfo(source, at));
        } catch (error) {
          if (await server.lstat(record)) continue;
          const reason = `The server would not write the Trash record: ${reasonOf(error)}`;
          await this.record({ type: 'failed', id, reason, at: this.now().getTime() });
          throw refuse(reason);
        }
        destination = candidate;
        info = record;
      }
      if (!destination || !info) {
        await this.record({
          type: 'failed',
          id,
          reason: serverTrashProblems.names,
          at: this.now().getTime(),
        });
        throw refuse(serverTrashProblems.names);
      }
      try {
        await server.rename(source, destination);
      } catch (error) {
        const reason = `The server would not move it: ${reasonOf(error)}`;
        await this.record({ type: 'failed', id, reason, info, at: this.now().getTime() });
        throw failure('VIEWER_REMOTE_TRASH_ORPHAN', serverTrashOrphan(name, reason, info));
      }
      const receipt: ServerTrashReceipt = {
        id,
        connection: parsed.connectionID,
        name,
        source,
        destination,
        info,
        proof,
        trashed: at.getTime(),
      };
      await this.record({ type: 'receipt', receipt });
      this.receipts.set(id, receipt);
      return receipt;
    });
  }

  /** The moves on one server that can still be undone, newest first. */
  async undoable(connection: string): Promise<ServerTrashReceipt[]> {
    await this.load();
    return [...this.receipts.values()]
      .filter((receipt) => receipt.connection === connection)
      .sort((a, b) => b.trashed - a.trashed);
  }

  /** One move that can still be undone. */
  async receipt(id: string): Promise<ServerTrashReceipt | undefined> {
    await this.load();
    return this.receipts.get(id);
  }

  /**
   * The checks an item passes before it is renamed out of the Trash, each naming what is wrong.
   * The folder it goes back to is the one the server resolves the recorded folder to, so a link
   * put in that path since cannot send the item to a place Viewer leaves alone. An Undo is `exact`:
   * its folder was resolved when the item was moved, and must still be that folder. Answers with
   * where the item now is.
   */
  private async back(
    server: Server,
    home: string,
    name: string,
    from: string,
    to: string,
    exact: boolean,
  ): Promise<string> {
    const changed = (message: string) => failure('VIEWER_REMOTE_TRASH_CHANGED', message);
    let folder: string | undefined;
    try {
      folder = await server.realpath(parentOf(to));
    } catch (error) {
      if (codeOf(error) !== 'ENOENT') throw error;
    }
    const parent = folder === undefined ? undefined : await server.lstat(folder);
    if (
      folder === undefined ||
      (exact && folder !== parentOf(to)) ||
      serverItemKind(parent?.permissions) !== 'directory'
    ) {
      throw changed(
        `The folder “${name}” was in is no longer on the server. It stays in the Trash.`,
      );
    }
    const target = join(folder, nameOf(to));
    // the home, a system folder, or a place inside a Trash
    if (isProtectedRemotePath(target, home)) {
      throw changed(`“${name}” was in a place Viewer does not put items back to.`);
    }
    if (await server.lstat(target)) {
      throw changed(
        `Another item is now named “${nameOf(to)}” in that folder. Rename it, then put “${name}” back.`,
      );
    }
    await server.rename(from, target);
    return target;
  }

  /**
   * Undoes one move: the item goes back under its name only while it is still what was moved, its
   * folder is still there and its name is free. Its Trash record stays, as the format expects of a
   * program that did not write the Trash itself.
   */
  undo(id: string, signal?: AbortSignal): Promise<void> {
    return this.load().then(() => {
      const receipt = this.receipts.get(id);
      if (!receipt) {
        throw failure('VIEWER_REMOTE_TRASH_UNKNOWN', 'This move can no longer be undone.');
      }
      return this.turn(receipt.connection, async () => {
        const server = new Server(this.options.remote, receipt.connection, signal);
        const changed = (message: string) => failure('VIEWER_REMOTE_TRASH_CHANGED', message);
        const own = await server.lstat(receipt.destination);
        if (!own) {
          throw changed(`“${receipt.name}” is no longer in the server’s Trash.`);
        }
        if (!proofMatches(receipt.proof, await this.proof(server, receipt.destination, own))) {
          throw changed(
            `“${receipt.name}” changed in the server’s Trash after it was moved there. It stays in the Trash.`,
          );
        }
        await this.back(
          server,
          await server.home(),
          receipt.name,
          receipt.destination,
          receipt.source,
          true,
        );
        await this.record({ type: 'restored', id, at: this.now().getTime() });
        this.receipts.delete(id);
      });
    });
  }

  /**
   * What a server's Trash holds that says where it came from: Viewer's moves and those of other
   * programs that keep the same Trash. Nothing is made on the server to answer.
   */
  async list(connection: string, signal?: AbortSignal): Promise<ServerTrashListing> {
    const server = new Server(this.options.remote, connection, signal);
    const home = await server.home();
    const account = (await server.lstat(home))?.uid;
    const found: (ServerTrashItem & { changed: number })[] = [];
    let more = 0;
    for (const place of serverTrashPlaces(home)) {
      if ((await this.place(server, place, home, account, false)) !== 'safe') continue;
      const records = new Map<string, number>();
      const info = await server.list(place.info);
      for (const item of info.entries) {
        if (item.kind === 'entry' && item.name.endsWith(trashInfoSuffix)) {
          records.set(item.name.slice(0, -trashInfoSuffix.length), item.attrs.mtime ?? 0);
        }
      }
      const files = await server.list(place.files);
      if (info.truncated || files.truncated) more++;
      for (const item of files.entries) {
        if (item.kind !== 'entry' || !records.has(item.name)) continue;
        const kind = serverItemKind(item.attrs.permissions) ?? 'other';
        found.push({
          name: item.name,
          root: place.root,
          kind,
          ...(kind === 'file' && item.attrs.size !== undefined
            ? { size: Number(item.attrs.size) }
            : {}),
          changed: records.get(item.name)!,
        });
      }
    }
    found.sort((a, b) => b.changed - a.changed || (a.name < b.name ? -1 : 1));
    const listed = found.slice(0, Math.min(trashListShown, remoteLimits.trashListItems));
    more += found.length - listed.length;
    const items: ServerTrashItem[] = [];
    for (const { changed, ...item } of listed) {
      const record = await this.readRecord(server, item.root, item.name);
      items.push({
        ...item,
        ...(record ? { original: record.path } : {}),
        ...(record?.deleted ? { deleted: record.deleted } : {}),
        // a record that cannot be read dates nothing
        ...(record && changed ? { removed: changed * 1000 } : {}),
      });
    }
    return { items, more };
  }

  private async readRecord(server: Server, root: string, name: string) {
    try {
      const text = await server.text(
        join(join(root, 'info'), name + trashInfoSuffix),
        trashInfoBytes,
      );
      return parseTrashInfo(text);
    } catch (error) {
      if (codeOf(error) === 'VIEWER_REMOTE_DISCONNECTED' || codeOf(error) === 'ABORT_ERR') {
        throw error;
      }
      return undefined;
    }
  }

  /**
   * Puts one item of the Trash back where its record says it was, and nowhere else. Answers with
   * that place.
   */
  restore(connection: string, root: string, name: string, signal?: AbortSignal): Promise<string> {
    return this.turn(connection, async () => {
      await this.load();
      const server = new Server(this.options.remote, connection, signal);
      const refuse = (message: string) => failure('VIEWER_REMOTE_TRASH_CHANGED', message);
      const home = await server.home();
      const place = serverTrashPlaces(home).find((item) => item.root === root);
      const account = (await server.lstat(home))?.uid;
      if (
        !place ||
        !name ||
        name.includes('/') ||
        name === '.' ||
        name === '..' ||
        !remotePath.safeParse(join(place.files, name)).success ||
        (await this.place(server, place, home, account, false)) !== 'safe'
      ) {
        throw refuse('This item is not in the Trash of your account on the server.');
      }
      const from = join(place.files, name);
      if (!(await server.lstat(from))) {
        throw refuse(`“${name}” is no longer in the server’s Trash.`);
      }
      const record = await this.readRecord(server, place.root, name);
      if (!record) {
        throw refuse(`The Trash record of “${name}” does not say where it was.`);
      }
      const restored = await this.back(server, home, name, from, record.path, false);
      for (const receipt of [...this.receipts.values()]) {
        if (receipt.connection === connection && receipt.destination === from) {
          await this.record({ type: 'restored', id: receipt.id, at: this.now().getTime() });
          this.receipts.delete(receipt.id);
        }
      }
      return restored;
    });
  }
}
