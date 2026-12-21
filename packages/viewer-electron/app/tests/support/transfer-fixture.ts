import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { afterEach } from 'vitest';
import type { CollisionDecision, OperationJob } from '../../src/domain/contracts';
import { Operations } from '../../src/desktop/operations/operations';
import { RemoteExecutor } from '../../src/desktop/operations/remote-executor';
import type { RemoteTransfersOptions } from '../../src/desktop/operations/remote-transfer';
import { ServerTrash } from '../../src/desktop/remote/server-trash';
import type { SFTPClient } from '../../src/desktop/remote/sftp/client';
import { temporaryRoot } from '../../tools/temporary';
import type { FakeSFTPOptions, FakeSFTPServer } from './fake-sftp-server';
import { sftpFixture } from './sftp-fixture';
import { performOnServers } from './sftp-perform';
import type { PerformedRequests } from './sftp-perform';

/** The day every server Trash in these tests records an item as put there. */
export const when = new Date('2026-12-20T10:11:12Z');
export const serverTrash = '/home/.viewer-trash';

/** Where a job says an item is going, as its record keeps it. */
export interface RecordedIntent {
  source: string;
  destination?: string;
  staging?: string;
}
/** A line of a job's record, as far as these tests read one. */
export interface RecordLine {
  t: string;
  receipt?: { undo: unknown[]; remoteUndo: unknown[]; intent?: RecordedIntent };
  intent?: RecordedIntent;
}

export interface TransferFixture {
  /** The servers by connection: `server01`, and `server02` when two were asked for. */
  servers: Map<string, FakeSFTPServer>;
  server: FakeSFTPServer;
  operations: Operations;
  trash: ServerTrash;
  performed: PerformedRequests;
  /** A folder of this Mac the tests copy from and to. */
  mac: string;
  /** Where this Mac's Trash puts what it is given. */
  macTrash: string;
  /** The files marked as downloaded, in the order they were marked. */
  marked: string[];
  /** Another service over the same records, as after Viewer starts again. */
  again(): Operations;
  ended(id: string, from?: Operations): Promise<OperationJob>;
  asking(id: string, from?: Operations): Promise<OperationJob>;
  answer(id: string, decision: CollisionDecision, from?: Operations): Promise<OperationJob>;
  record(id: string): Promise<RecordLine[]>;
  /** The names in a server folder. */
  names(folder: string, connection?: string): string[];
  /** The names in a folder of this Mac. */
  local(folder: string): Promise<string[]>;
  /** What this Mac's Trash holds, by the names items had. */
  macTrashed(): Promise<string[]>;
}

export const at = (file: string, connection = 'server01') => `viewer-sftp://${connection}${file}`;

const fakes: FakeSFTPServer[] = [];
const services: Operations[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) await service.close();
  // stopping also checks that no removal, replacement or truncation packet was ever sent
  for (const server of fakes.splice(0)) server.stop();
});

/** Waits for a job to reach a status, as File Operations hears it change. */
function watcher() {
  const waiting = new Set<() => void>();
  return {
    changed: () => {
      for (const wake of [...waiting]) wake();
    },
    async until(operations: Operations, id: string, status: OperationJob['status']) {
      for (;;) {
        const job = operations.all().find((item) => item.id === id);
        if (job?.status === status) return job;
        await new Promise<void>((resolve) => {
          const wake = () => {
            waiting.delete(wake);
            resolve();
          };
          waiting.add(wake);
        });
      }
    },
  };
}

/**
 * An operations service with server connections, over fake servers and real folders of this Mac.
 * This Mac's Trash is a folder of the test, which items are moved into, as the Trash takes them.
 */
export async function transferFixture(
  options: FakeSFTPOptions = {},
  more: {
    servers?: number;
    second?: FakeSFTPOptions;
    transfers?: Partial<RemoteTransfersOptions>;
    /** This Mac's Trash refuses items as a volume without one does. */
    noMacTrash?: boolean;
    /** Called as a job opens files of this Mac, before it reads or changes them. */
    access?: (files: readonly string[]) => Promise<void>;
  } = {},
): Promise<TransferFixture> {
  const clients = new Map<string, { client: SFTPClient }>();
  const servers = new Map<string, FakeSFTPServer>();
  for (let index = 1; index <= (more.servers ?? 1); index++) {
    const { client, server } = sftpFixture(index === 1 ? options : (more.second ?? options));
    fakes.push(server);
    await client.connect();
    const id = `server0${index}`;
    clients.set(id, { client });
    servers.set(id, server);
    server.directory('/home/site');
  }
  const performed = performOnServers(clients);
  const root = await temporaryRoot('viewer-remote-transfer-');
  const mac = path.join(root, 'mac');
  const macTrash = path.join(root, 'Trash');
  const dataPath = path.join(root, 'data');
  for (const folder of [mac, macTrash, dataPath]) await mkdir(folder);
  const trash = new ServerTrash({ remote: performed, now: () => when });
  const marked: string[] = [];
  const watch = watcher();
  const make = () => {
    const operations = new Operations(
      async (file) => {
        if (more.noMacTrash)
          throw Object.assign(new Error('This volume has no Trash.'), { code: 'ENOTSUP' });
        const directory = (await lstat(file)).isDirectory();
        const to = path.join(macTrash, `${randomUUID()} ${path.basename(file)}`);
        await rename(file, to);
        return { path: to, directory };
      },
      watch.changed,
      undefined,
      undefined,
      more.access,
      dataPath,
    );
    operations.useRemote(new RemoteExecutor({ remote: performed, trash, changed: () => {} }), {
      quarantine: (file) => marked.push(file),
      ...more.transfers,
    });
    services.push(operations);
    return operations;
  };
  const operations = make();
  const ended = async (id: string, from = operations) => {
    await from.drained();
    return from.all().find((job) => job.id === id)!;
  };
  const asking = (id: string, from = operations) => watch.until(from, id, 'collision');
  return {
    servers,
    server: servers.get('server01')!,
    operations,
    trash,
    performed,
    mac,
    macTrash,
    marked,
    again: make,
    ended,
    asking,
    answer: async (id, decision, from = operations) => {
      const job = await asking(id, from);
      from.resolve(id, decision, false, job.revision);
      return ended(id, from);
    },
    record: async (id) =>
      (await readFile(path.join(dataPath, 'operation-journal-v2', id + '.rjsonl'), 'utf8'))
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as RecordLine),
    names: (folder, connection = 'server01') =>
      [...servers.get(connection)!.nodes.keys()]
        .filter((file) => file !== '/' && path.posix.dirname(file) === folder)
        .map((file) => path.posix.basename(file))
        .sort(),
    local: async (folder) => (await readdir(folder)).sort(),
    macTrashed: async () =>
      (await readdir(macTrash)).map((name) => name.slice(name.indexOf(' ') + 1)).sort(),
  };
}

/** Bytes that differ from block to block. */
export const pattern = (length: number) =>
  Buffer.from(Array.from({ length }, (_, index) => index % 251));
