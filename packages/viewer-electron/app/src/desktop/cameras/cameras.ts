import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { spawn } from 'node:child_process';
import { utimes } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { lstat } from '@/desktop/files/stats';
import { exists } from '@/desktop/files/filesystem';
import { keepBothName } from '@/desktop/operations/file-transfer';
import type { Operations } from '@/desktop/operations/operations';
import { privateStage } from '@/desktop/operations/staging';
import { helperEnvironment } from '@/desktop/remote/webdav';
import { errorMessage } from '@/domain/errors';
import type {
  CameraEvent,
  CameraImportResult,
  CameraItem,
  CameraReply,
  CameraRequest,
} from '@/domain/files/cameras';
import { savedAttachmentName } from '@/domain/previews/mail/attachments';

const number = z.number().int().positive();
const text = z.string().max(2000);
/** A line of `viewer-cameras` (tools/cameras.swift). Names and sizes are the device's own claims. */
const helperEvent = z.union([
  z.object({ devices: z.array(z.object({ id: text, name: text, kind: text }).strict()).max(64) }),
  z.object({ state: z.enum(['opening', 'locked', 'ready', 'gone', 'failed']), device: text }),
  z.object({
    device: text,
    items: z
      .array(
        z
          .object({
            id: number,
            name: text,
            size: z.number().nonnegative(),
            taken: z.number().optional(),
            type: text.optional(),
          })
          .strict(),
      )
      .max(500),
  }),
  z.object({ thumbnail: number, png: z.string().max(3_000_000).optional() }),
  z.object({ progress: number, done: z.number().nonnegative() }),
  z.object({ saved: number, name: text }),
  z.object({ refused: number, reason: text }),
]);

type Launch = () => ChildProcessWithoutNullStreams;
export const cameraHelper =
  (file: string): Launch =>
  () =>
    spawn(file, [], { stdio: ['pipe', 'pipe', 'pipe'], env: helperEnvironment() });

/** The helper's own words for a refusal; any other reason is macOS's sentence. */
const refusals: Readonly<Record<string, string>> = {
  gone: 'This item is no longer on the device.',
  unnamed: 'The device gave an unusable file name.',
};

class ImportCancelled extends Error {}

interface Session {
  owner: number;
  child: ChildProcessWithoutNullStreams;
  device?: string;
  items: Map<number, CameraItem>;
  thumbnails: Map<number, ((image: string) => void)[]>;
  /** The item being saved: the helper is asked for one at a time. */
  saving?: {
    item: CameraItem;
    done(bytes: number): void;
    resolve(name: string): void;
    reject(error: Error): void;
  };
  importing?: AbortController;
}

interface CameraPorts {
  launch: Launch;
  access(files: readonly string[]): Promise<void>;
  operations: Pick<Operations, 'exclusive'>;
  trash(file: string): Promise<unknown>;
  emit(owner: number, event: CameraEvent): void;
}

/**
 * Phones and cameras, for the one window that has Import from Phone or Camera open. A device is only
 * read: neither this nor the helper has a request that deletes or changes anything on one.
 */
export class Cameras {
  private session?: Session;
  constructor(private ports: CameraPorts) {}

  async request(owner: number, request: CameraRequest): Promise<CameraReply> {
    if (request.kind === 'start') return this.start(owner);
    if (request.kind === 'stop') return this.stopOwner(owner);
    const session = this.session;
    if (!session || session.owner !== owner)
      throw new Error('Open Import from Phone or Camera again.');
    switch (request.kind) {
      case 'open':
        if (session.importing) throw new Error('Wait for the import to finish, or cancel it.');
        session.device = request.device;
        this.forget(session);
        return this.send(session, { open: request.device });
      case 'thumbnail':
        return this.thumbnail(session, request.item);
      case 'import':
        return this.import(session, request);
      case 'cancel':
        session.importing?.abort();
        return this.send(session, { cancel: true });
    }
  }
  stopOwner(owner: number): undefined {
    if (this.session?.owner === owner) this.end(this.session);
    return undefined;
  }
  close(): void {
    if (this.session) this.end(this.session);
  }

  private start(owner: number): undefined {
    if (this.session) this.end(this.session);
    const child = this.ports.launch();
    const session: Session = { owner, child, items: new Map(), thumbnails: new Map() };
    this.session = session;
    const lines = createInterface({ input: child.stdout });
    lines.on('line', (line) => this.heard(session, line));
    child.stdin.on('error', () => {});
    child.stderr.resume();
    const ended = () => {
      if (this.session !== session) return;
      this.end(session);
      this.ports.emit(owner, { kind: 'ended' });
    };
    child.once('error', ended);
    child.once('close', ended);
    return undefined;
  }
  private end(session: Session): void {
    if (this.session === session) this.session = undefined;
    session.importing?.abort();
    this.forget(session);
    session.saving?.reject(new Error('The device was disconnected.'));
    // the helper ends with its input; one that does not is stopped
    session.child.stdin.end();
    const force = setTimeout(() => session.child.kill('SIGKILL'), 2000);
    force.unref();
    session.child.once('close', () => clearTimeout(force));
  }
  private forget(session: Session): void {
    session.items.clear();
    for (const waiting of session.thumbnails.values()) for (const resolve of waiting) resolve('');
    session.thumbnails.clear();
  }
  private send(session: Session, value: object): undefined {
    if (session.child.stdin.writable) session.child.stdin.write(JSON.stringify(value) + '\n');
    return undefined;
  }

  private heard(session: Session, line: string): void {
    if (this.session !== session) return;
    let event: z.infer<typeof helperEvent>;
    try {
      event = helperEvent.parse(JSON.parse(line));
    } catch {
      return;
    }
    const emit = (value: CameraEvent) => this.ports.emit(session.owner, value);
    if ('devices' in event) emit({ kind: 'devices', devices: event.devices });
    else if ('items' in event) {
      if (event.device !== session.device) return;
      for (const item of event.items) session.items.set(item.id, item);
      emit({ kind: 'items', device: event.device, items: event.items });
    } else if ('state' in event) {
      if (event.device !== session.device) return;
      if (event.state === 'gone') {
        session.saving?.reject(new Error('The device was disconnected.'));
        this.forget(session);
      }
      emit({ kind: 'state', device: event.device, state: event.state });
    } else if ('thumbnail' in event) {
      const image = event.png ? 'data:image/png;base64,' + event.png : '';
      for (const resolve of session.thumbnails.get(event.thumbnail) ?? []) resolve(image);
      session.thumbnails.delete(event.thumbnail);
    } else {
      const saving = session.saving;
      if ('progress' in event) {
        if (saving?.item.id === event.progress) saving.done(event.done);
      } else if ('saved' in event) {
        if (saving?.item.id === event.saved) saving.resolve(event.name);
      } else if (saving?.item.id === event.refused)
        saving.reject(
          event.reason === 'cancelled'
            ? new ImportCancelled()
            : new Error(refusals[event.reason] ?? event.reason),
        );
    }
  }

  private thumbnail(session: Session, item: number): Promise<string> {
    if (!session.items.has(item)) return Promise.resolve('');
    return new Promise((resolve) => {
      const waiting = session.thumbnails.get(item);
      if (waiting) waiting.push(resolve);
      else {
        session.thumbnails.set(item, [resolve]);
        this.send(session, { thumbnail: item });
      }
    });
  }

  private async import(
    session: Session,
    request: Extract<CameraRequest, { kind: 'import' }>,
  ): Promise<CameraImportResult> {
    if (session.importing) throw new Error('An import is already running.');
    const folder = path.resolve(request.destination);
    await this.ports.access([folder]);
    if (!(await lstat(folder)).isDirectory()) throw new Error('Choose a folder to import into.');
    const abort = new AbortController();
    session.importing = abort;
    const result: CameraImportResult = { saved: [], skipped: 0, failed: [], cancelled: false };
    const stage = await privateStage(folder, '.viewer-import-', this.ports.trash).catch(
      (error: unknown) => {
        session.importing = undefined;
        throw error;
      },
    );
    const total = request.items.length;
    // kept from the start: a device that goes takes its list with it
    const names = new Map(request.items.map((id) => [id, session.items.get(id)?.name]));
    try {
      for (const [index, id] of request.items.entries()) {
        if (abort.signal.aborted) break;
        const item = session.items.get(id);
        const name = item ? savedAttachmentName(item.name) : '';
        const progress = (fraction: number) =>
          this.ports.emit(session.owner, { kind: 'progress', done: index, total, name, fraction });
        progress(0);
        try {
          if (!item) throw new Error('This item is no longer on the device.');
          const target = path.join(folder, name);
          if (request.skipExisting && (await sameFile(target, item))) {
            result.skipped++;
            continue;
          }
          const staged = await this.save(session, item, path.dirname(stage.file), progress);
          if (abort.signal.aborted) break;
          result.saved.push(await this.publish(staged, target));
        } catch (error) {
          if (error instanceof ImportCancelled || abort.signal.aborted) break;
          result.failed.push({ name: names.get(id) ?? String(id), reason: errorMessage(error) });
          // nothing more comes from a device that went
          if (this.session !== session || !session.items.size) {
            for (const rest of request.items.slice(index + 1))
              result.failed.push({
                name: names.get(rest) ?? String(rest),
                reason: 'The device was disconnected.',
              });
            break;
          }
        }
      }
      result.cancelled = abort.signal.aborted;
    } finally {
      session.importing = undefined;
      result.kept = await stage.dispose();
    }
    return result;
  }

  /** One item, whole, under a name of Viewer's own in its private folder. */
  private async save(
    session: Session,
    item: CameraItem,
    folder: string,
    progress: (fraction: number) => void,
  ): Promise<string> {
    const wanted = `${item.id}${path.extname(savedAttachmentName(item.name))}`;
    // the device may have gone while the folder was looked at, and would never answer
    if (!session.items.has(item.id)) throw new Error('The device was disconnected.');
    const saved = await new Promise<string>((resolve, reject) => {
      session.saving = {
        item,
        done: (bytes) => progress(item.size ? Math.min(1, bytes / item.size) : 0),
        resolve,
        reject,
      };
      this.send(session, { save: item.id, folder, name: wanted });
    }).finally(() => {
      session.saving = undefined;
    });
    if (path.basename(saved) !== saved) throw new Error('The device gave an unusable file name.');
    const file = path.join(folder, saved);
    const info = await lstat(file);
    if (!info.isFile() || (item.size > 0 && info.size !== item.size))
      throw new Error('The device sent only part of this item.');
    // the day it was taken, as Finder's own import keeps it
    if (item.taken) await utimes(file, new Date(), new Date(item.taken)).catch(() => {});
    return file;
  }

  /** Gives a whole item its name in the folder, beside what is there: nothing is replaced. */
  private publish(staged: string, target: string): Promise<string> {
    return this.ports.operations.exclusive(
      async (publish) => {
        const free = (await exists(target)) ? await keepBothName(target) : target;
        await publish(staged, free);
        return free;
      },
      () => [staged, target],
    );
  }
}

async function sameFile(file: string, item: CameraItem): Promise<boolean> {
  const info = await lstat(file).catch(() => undefined);
  return !!info?.isFile() && item.size > 0 && info.size === item.size;
}
