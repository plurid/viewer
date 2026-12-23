import {
  itemIdentity,
  versionIdentity,
  syntheticInode,
  temporalIdentity,
  legacyIdentityParts,
} from '@/domain/files/item-identity';
import { lstat } from '@/desktop/files/stats';
import path from 'node:path';
import { imageConversions } from '@/domain/contracts';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, readdir, readlink, rename } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { optimizationOutcomeSchema } from '@/domain/operations/optimization-target';
import { transformPlanSchema } from '@/domain/operations/transforms';
import { archiveFormats } from '@/domain/operations/archives';
import { diskImageFormats } from '@/domain/operations/disk-images';
import { correctionReportSchema } from '@/domain/fabrication/plan';
import { DocumentStore } from '@/desktop/persistence/document-store';
import { discardOwnTemporaryFile, removePrivateData } from './removal';
import { sourceVersionSchema } from '@/domain/files/inspection';
import { jobStatuses } from '@/domain/operations/jobs';
import { remoteLocation, remotePath } from '@/domain/remote/location';
import { trashProofSchema } from '@/domain/remote/trash';

const file = z
  .string()
  .min(1)
  .max(32768)
  .refine((value) => path.isAbsolute(value) && !value.includes('\0'));
/** A place in a job that involves a server: on this Mac, or in a folder of the server. */
const place = z
  .string()
  .min(1)
  .max(32768)
  .refine(
    (value) =>
      remoteLocation.safeParse(value).success || (path.isAbsolute(value) && !value.includes('\0')),
  );
const kind = z.enum([
  'copy',
  'move',
  'transfer',
  'duplicate',
  'alias',
  'rename',
  'mkdir',
  'mkfile',
  'trash',
  'compress',
  'archive-add',
  'extract',
  'convert',
  'disk-image',
  'admin-copy',
  'rewrite',
]);
const count = z.number().nonnegative().finite();
export const undoStepSchema = z
  .object({
    from: file,
    to: z.string().max(32768),
    identity: z
      .string()
      .max(200)
      .transform((value) => temporalIdentity(value)),
    modified: count,
    size: count,
    caseOnly: z.boolean().optional(),
    remove: z.boolean().optional(),
    proof: z.string().length(64).optional(),
    proofVersion: z.literal(2).optional(),
    proofSynthetic: z.array(z.string().max(32768)).max(10000).optional(),
    proofBirthtime: z.literal(true).optional(),
    trash: z.boolean().optional(),
    bookmark: z.string().min(1).max(65536).optional(),
    directory: z.boolean().optional(),
  })
  .strict();
/**
 * What Undo checks of an item on a server before it renames it back: its type and permissions, its
 * owner, its size and the second it last changed. SFTP gives an item no identity beyond these.
 */
const remoteRenameStepSchema = z
  .object({
    from: remoteLocation,
    to: remoteLocation,
    mode: count,
    size: count,
    modified: count,
    owner: count.optional(),
    group: count.optional(),
  })
  .strict();
/**
 * A move to the Trash of the account on a server: `from` is the item in the Trash and `to` where it
 * was. Undo checks the proof of the item and everything in it, and leaves the Trash record there.
 */
const remoteTrashStepSchema = z
  .object({
    from: remoteLocation,
    to: remoteLocation,
    trash: z
      .object({
        /** The Trash record written beside the item. */
        info: remotePath,
        /** Milliseconds since 1970. */
        trashed: count,
        proof: trashProofSchema,
      })
      .strict(),
  })
  .strict();
/**
 * An item a job made on a server, such as a copy. Undo moves it to the Trash of the account there,
 * once it is seen to be what the job made. `undoing` is where an Undo set out to put it in that
 * Trash: when its answer is lost, the next Undo finds the item there and has nothing left to do.
 * A folder's own facts change with what it holds, so a folder the job made also keeps `proof`, what
 * it held as it was made, which Undo compares item by item.
 */
const remoteMadeStepSchema = z
  .object({
    made: remoteLocation,
    mode: count,
    size: count,
    modified: count,
    owner: count.optional(),
    group: count.optional(),
    undoing: remoteLocation.optional(),
    proof: trashProofSchema.optional(),
  })
  .strict();
export const remoteUndoStepSchema = z.union([
  remoteRenameStepSchema,
  remoteTrashStepSchema,
  remoteMadeStepSchema,
]);
export type RemoteRenameStep = z.infer<typeof remoteRenameStepSchema>;
export type RemoteTrashStep = z.infer<typeof remoteTrashStepSchema>;
export type RemoteMadeStep = z.infer<typeof remoteMadeStepSchema>;
export type RemoteUndoStep = RemoteRenameStep | RemoteTrashStep | RemoteMadeStep;
/** The places on a server that undoing a step may change. */
export function remoteStepPlaces(step: RemoteUndoStep): string[] {
  return 'made' in step ? [step.made] : [step.from, step.to];
}
/** A job, its intent and its request, over the places its record may name. */
function shapes(file: z.ZodType<string>) {
  const job = z
    .object({
      id: z.uuid(),
      revision: count,
      kind,
      status: z.enum(jobStatuses),
      sources: z.array(file).max(10000),
      destination: file.optional(),
      current: file.optional(),
      bytesDone: count,
      progress: z.number().finite().min(0).max(1).optional(),
      detail: z.string().max(500).optional(),
      bytesTotal: count,
      itemsDone: count,
      itemsTotal: count,
      completed: z
        .array(
          z
            .object({
              source: z.string().max(32768),
              destination: file.optional(),
              inputBytes: count.optional(),
              outputBytes: count.optional(),
              optimized: z.boolean().optional(),
              targetSize: optimizationOutcomeSchema.optional(),
              correction: correctionReportSchema.optional(),
            })
            .strict(),
        )
        .max(10000),
      errors: z
        .array(z.object({ path: z.string().max(32768), message: z.string().max(4000) }).strict())
        .max(10000),
      errorCount: count,
      collision: z
        .object({
          source: z.union([z.literal(''), file]),
          destination: file,
          replaceable: z.boolean().optional(),
        })
        .optional(),
      undoable: z.boolean(),
      historyOrder: z.number().int().nonnegative().optional(),
      dismissed: z.boolean().optional(),
      redoable: z.boolean().optional(),
      refused: z.array(file).max(10000).optional(),
      recovery: z
        .object({
          source: z.string().max(32768),
          destination: file.optional(),
          staging: file.optional(),
        })
        .strict()
        .optional(),
    })
    .strict();
  const intent = z
    .object({
      source: z.string().max(32768),
      destination: file.optional(),
      staging: file.optional(),
    })
    .strict();
  const request = z
    .object({
      kind,
      sources: z.array(file).max(10000),
      destination: file.optional(),
      name: z.string().max(255).optional(),
      conversion: z.enum(imageConversions).optional(),
      imageFormat: z.enum(diskImageFormats).optional(),
      archiveFormat: z.enum(archiveFormats).optional(),
      passwordTicket: z.string().uuid().optional(),
      transform: transformPlanSchema.optional(),
      reviewedDestination: z
        .object({ path: file, identity: z.string().max(300) })
        .strict()
        .optional(),
      preparedTransforms: z
        .array(z.object({ path: file, id: z.string().uuid() }).strict())
        .max(1000)
        .optional(),
      expectedSources: z
        .array(z.object({ path: file, version: sourceVersionSchema }).strict())
        .max(10000)
        .optional(),
      expectedContents: z
        .array(z.object({ path: file, proof: z.string().length(64) }).strict())
        .max(10000)
        .optional(),
      textSHA256: z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .optional(),
      textBytes: count.optional(),
      imageBytes: count.optional(),
    })
    .strict();
  return { job, intent, request };
}
type Shapes = ReturnType<typeof shapes>;
const local = shapes(file);
const mixed = shapes(place);
const record = z
  .object({
    job: local.job,
    request: local.request,
    // Replace adds a Trash step beside each item's own step.
    undo: z.array(undoStepSchema).max(30000),
    intent: local.intent.optional(),
  })
  .strict();
/** The receipt of a job that involves a server. Its steps on the server are kept apart. */
const remoteRecord = z
  .object({
    job: mixed.job,
    request: mixed.request,
    undo: z.array(undoStepSchema).max(30000),
    remoteUndo: z.array(remoteUndoStepSchema).max(30000),
    intent: mixed.intent.optional(),
  })
  .strict();
const document = z.object({ version: z.literal(1), records: z.array(record).max(100) }).strict();
/** A job's receipt. One that involves a server carries `remoteUndo`, empty or not. */
export type OperationReceipt = z.infer<typeof record> & { remoteUndo?: RemoteUndoStep[] };
/** A local job's log, and the log of a job that involves a server: older builds read `.jsonl` only. */
const localSuffix = '.jsonl';
const remoteSuffix = '.rjsonl';
export const operationJournal = (dataPath: string) =>
  new DocumentStore(path.join(dataPath, 'operation-journal-v1.json'), (value) =>
    document.parse(value),
  );

/** The most items an output may hold for Undo to remove it. */
export const outputProofLimit = 10000;
export type OutputProofVersion = 1 | 2;
export type ProofFailure = 'limit' | 'legacy-identity' | 'changed';
export interface OutputEvidence {
  /** Counts describe the very entries included in the proof. Symbolic links are never followed. */
  contents?: { items: number; bytes: number; links: number };
  proof?: string;
  proofVersion?: 2;
  failure?: ProofFailure;
  exactProof?: string;
  proofSynthetic?: string[];
  proofBirthtime?: true;
}

/** Safe trees retain the earlier byte layout. Large identities need a versioned proof; synthetic
 * IDs contribute device/type while the path, size, dates, mode and link target still bind content. */
export async function outputEvidence(
  root: string,
  version?: OutputProofVersion,
  proofSynthetic?: readonly string[],
  proofBirthtime?: true,
): Promise<OutputEvidence> {
  const temporal = createHash('sha256');
  const exact = version === 2 && !proofBirthtime ? createHash('sha256') : undefined;
  let large = false;
  const synthetic = new Set(proofSynthetic);
  const recordedSynthetic: string[] = [];
  const queue = [''];
  let count = 0;
  let contents: OutputEvidence['contents'];
  while (queue.length) {
    if (++count > outputProofLimit) return { failure: 'limit' };
    const relative = queue.pop()!;
    const file = path.join(root, relative);
    const info = await lstat(file);
    if (!relative && info.isDirectory()) contents = { items: 0, bytes: 0, links: 0 };
    if (relative && contents) {
      contents.items++;
      if (info.isFile()) contents.bytes += info.size;
      else if (info.isSymbolicLink()) contents.links++;
    }
    const previous = legacyIdentityParts(info);
    if (!previous) large = true;
    const unstable = info.isFile() && syntheticInode(info);
    if (version === 2 && unstable && !proofBirthtime) return { failure: 'legacy-identity' };
    if (synthetic.has(relative) && !unstable) return { failure: 'changed' };
    if (unstable) {
      recordedSynthetic.push(relative);
      large = true;
    }
    const metadata = [
      info.size,
      info.mtimeMs,
      info.ctimeMs,
      info.mode,
      info.isSymbolicLink() ? await readlink(file) : '',
    ];
    temporal.update(
      JSON.stringify([
        relative,
        ...(unstable ? [versionIdentity(info)] : (previous ?? [versionIdentity(info)])),
        ...metadata,
      ]),
    );
    exact?.update(JSON.stringify([relative, itemIdentity(info), ...metadata]));
    if (info.isDirectory())
      for (const name of (await readdir(file)).sort().reverse())
        queue.push(path.join(relative, name));
  }
  if (version === 1 && large) return { failure: 'changed' };
  if (version === 2 || large)
    return {
      contents,
      proof: temporal.digest('hex'),
      proofVersion: 2,
      exactProof: exact?.digest('hex'),
      ...(recordedSynthetic.length
        ? { proofSynthetic: recordedSynthetic, proofBirthtime: true }
        : {}),
    };
  return { contents, proof: temporal.digest('hex') };
}

export async function outputProof(
  root: string,
  version?: OutputProofVersion,
): Promise<string | undefined> {
  return (await outputEvidence(root, version)).proof;
}

export async function matchesOutputProof(
  root: string,
  proof: string,
  version?: OutputProofVersion,
  proofSynthetic?: readonly string[],
  proofBirthtime?: true,
): Promise<{ matches: boolean; failure?: ProofFailure }> {
  const current = await outputEvidence(root, version ?? 1, proofSynthetic, proofBirthtime);
  return {
    matches: current.proof === proof || (version === 2 && current.exactProof === proof),
    failure: current.failure,
  };
}

/** The lines a job's log is made of, over one kind of receipt. */
function lines<Receipt extends z.ZodType>(shape: Shapes, receipt: Receipt) {
  return [
    z.object({ t: z.literal('start'), sequence: count, receipt }).strict(),
    // Sources and destination never change after the start line, so updates omit them.
    z
      .object({
        t: z.literal('job'),
        job: shape.job.omit({ completed: true, errors: true, sources: true, destination: true }),
      })
      .strict(),
    z
      .object({
        t: z.literal('completed'),
        items: z.array(shape.job.shape.completed.element).max(10000),
      })
      .strict(),
    z
      .object({ t: z.literal('errors'), items: z.array(shape.job.shape.errors.element).max(10000) })
      .strict(),
    z.object({ t: z.literal('undo'), steps: z.array(undoStepSchema).max(30000) }).strict(),
    z.object({ t: z.literal('undo-keep'), count: z.number().int().min(0).max(30000) }).strict(),
    z.object({ t: z.literal('undo-set'), undo: z.array(undoStepSchema).max(30000) }).strict(),
    z.object({ t: z.literal('intent'), intent: shape.intent.nullable() }).strict(),
  ] as const;
}
/** One append-only line in a job's log. Replaying them rebuilds the receipt. */
const event = z.discriminatedUnion('t', [...lines(local, record)]);
/** A line in the log of a job that involves a server: its steps there are written whole. */
const remoteEvent = z.discriminatedUnion('t', [
  ...lines(mixed, remoteRecord),
  z
    .object({ t: z.literal('remote-undo'), steps: z.array(remoteUndoStepSchema).max(30000) })
    .strict(),
]);
type LogEvent = z.infer<typeof event> | z.infer<typeof remoteEvent>;
interface Written {
  file: string;
  /** Whether the log is of a job that involves a server. */
  remote: boolean;
  sequence: number;
  completed: number;
  errors: number;
  undoSteps: OperationReceipt['undo'];
  remoteUndo: string;
  meta: string;
  intent: string;
}
const metaOf = (receipt: OperationReceipt) => {
  const {
    completed: _completed,
    errors: _errors,
    sources: _sources,
    destination: _destination,
    ...meta
  } = receipt.job;
  return meta;
};
async function syncDirectory(directory: string): Promise<void> {
  if (process.platform === 'win32') return;
  const handle = await open(directory, constants.O_RDONLY | (constants.O_DIRECTORY || 0));
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/**
 * Durable operation receipts as one append-only log per job. Each checkpoint
 * appends only what changed and is synced, so a long job costs linear rather than
 * quadratic writes; a finished job is compacted to a single line. A torn final
 * line (a crash during its write) is ignored because nothing acted on it; any
 * other unreadable log is renamed aside, never deleted or replayed.
 */
export class OperationLog {
  readonly directory: string;
  private written = new Map<string, Written>();
  private writes: Promise<void> = Promise.resolve();
  private sequence = Date.now() * 1000;
  constructor(private dataPath: string) {
    this.directory = path.join(dataPath, 'operation-journal-v2');
  }
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const task = this.writes.catch(() => {}).then(work);
    this.writes = task.then(
      () => {},
      () => {},
    );
    return task;
  }
  flush(): Promise<void> {
    return this.writes;
  }
  /** Reads every job log, migrating a version 1 journal first. */
  load(): Promise<{ receipts: OperationReceipt[]; notices: string[] }> {
    return this.serial(async () => {
      const notices: string[] = [];
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      await this.migrate(notices);
      const loaded: { sequence: number; receipt: OperationReceipt }[] = [];
      for (const name of await readdir(this.directory)) {
        if (!name.endsWith(localSuffix) && !name.endsWith(remoteSuffix)) continue;
        const file = path.join(this.directory, name);
        const entry = await this.read(file).catch(async (error: Error) => {
          const kept = `${file}.unreadable-${Date.now()}`;
          await rename(file, kept);
          notices.push(
            `A file operation record couldn’t be read, so that operation can’t be undone. Viewer kept the record at ${kept}. (${error.message})`,
          );
          return undefined;
        });
        if (entry) loaded.push(entry);
      }
      loaded.sort((a, b) => a.sequence - b.sequence);
      return { receipts: loaded.map((entry) => entry.receipt), notices };
    });
  }
  private async read(file: string): Promise<{ sequence: number; receipt: OperationReceipt }> {
    const info = await lstat(file);
    if (!info.isFile() || info.size > 256 * 1024 * 1024)
      throw new Error('The record is not a regular file or exceeds its size limit.');
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    let text: string;
    try {
      text = await handle.readFile('utf8');
    } finally {
      await handle.close();
    }
    const remote = file.endsWith(remoteSuffix);
    const lines = text.split('\n');
    // Only an unterminated final line can be a torn write.
    const complete = lines.slice(0, -1);
    let start: Extract<LogEvent, { t: 'start' }> | undefined;
    let receipt: OperationReceipt | undefined;
    for (const line of complete) {
      if (!line) continue;
      const value: LogEvent = (remote ? remoteEvent : event).parse(JSON.parse(line));
      if (value.t === 'start') {
        start = value;
        receipt = structuredClone(value.receipt);
        continue;
      }
      if (!receipt) throw new Error('The record does not begin with its job.');
      // A status line is complete: cleared optional fields must not linger.
      if (value.t === 'job')
        receipt.job = {
          ...value.job,
          sources: receipt.job.sources,
          ...(receipt.job.destination ? { destination: receipt.job.destination } : {}),
          completed: receipt.job.completed,
          errors: receipt.job.errors,
        };
      else if (value.t === 'completed') receipt.job.completed.push(...value.items);
      else if (value.t === 'errors') receipt.job.errors.push(...value.items);
      else if (value.t === 'undo') receipt.undo.push(...value.steps);
      else if (value.t === 'undo-keep') {
        if (value.count > receipt.undo.length)
          throw new Error('The undo record length is out of bounds.');
        receipt.undo.length = value.count;
      } else if (value.t === 'undo-set') receipt.undo = value.undo;
      else if (value.t === 'remote-undo') receipt.remoteUndo = value.steps;
      else receipt.intent = value.intent ?? undefined;
    }
    if (!start || !receipt) throw new Error('The record is empty.');
    const parsed: OperationReceipt = (remote ? remoteRecord : record).parse(receipt);
    // A torn final line is skipped above, but the next append would follow its bytes and turn
    // them into a complete, unreadable line. The record is rewritten whole first; if that fails,
    // it still loads now.
    if (lines.at(-1)) await this.rewrite(file, start.sequence, parsed).catch(() => {});
    this.written.set(parsed.job.id, {
      file,
      remote,
      sequence: start.sequence,
      ...this.counts(parsed),
    });
    return { sequence: start.sequence, receipt: parsed };
  }
  private counts(receipt: OperationReceipt) {
    return {
      completed: receipt.job.completed.length,
      errors: receipt.job.errors.length,
      undoSteps: [...receipt.undo],
      remoteUndo: JSON.stringify(receipt.remoteUndo ?? []),
      meta: JSON.stringify(metaOf(receipt)),
      intent: JSON.stringify(receipt.intent ?? null),
    };
  }
  /** Version 1 kept every receipt in one document; it is converted once and kept. */
  private async migrate(notices: string[]): Promise<void> {
    const previous = operationJournal(this.dataPath);
    let document;
    try {
      document = await previous.load();
    } catch (error) {
      if (!(error instanceof SyntaxError || error instanceof z.ZodError)) throw error;
      const kept = `${previous.file}.unreadable-${Date.now()}`;
      await rename(previous.file, kept);
      notices.push(
        `Recent file operation history couldn’t be read, so earlier operations can’t be undone. Viewer kept it at ${kept}.`,
      );
      return;
    }
    if (!document) return;
    for (const [index, receipt] of document.records.entries()) {
      const file = this.fileFor(receipt.job.id);
      // An earlier, interrupted migration may already have written this job.
      if (
        await lstat(file).then(
          () => true,
          () => false,
        )
      )
        continue;
      await this.writeCompact(file, index, receipt, 'wx');
    }
    await rename(previous.file, `${previous.file}.migrated-${Date.now()}`);
  }
  private fileFor(id: string, remote = false): string {
    return path.join(this.directory, id + (remote ? remoteSuffix : localSuffix));
  }
  /**
   * Appends what changed since the job's last record. `durable` syncs it, as an intent must be before the change it covers;
   * a record of what is already done may wait for the next sync, which carries it too.
   */
  record(receipt: OperationReceipt, durable = true): Promise<void> {
    return this.serial(async () => {
      const written = this.written.get(receipt.job.id);
      if (!written) {
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        const remote = receipt.remoteUndo !== undefined;
        const file = this.fileFor(receipt.job.id, remote),
          sequence = this.sequence++;
        await this.writeCompact(file, sequence, receipt, 'wx');
        this.written.set(receipt.job.id, { file, remote, sequence, ...this.counts(receipt) });
        return;
      }
      const events: LogEvent[] = [];
      const meta = JSON.stringify(metaOf(receipt));
      if (meta !== written.meta) events.push({ t: 'job', job: metaOf(receipt) });
      if (receipt.job.completed.length > written.completed)
        events.push({ t: 'completed', items: receipt.job.completed.slice(written.completed) });
      if (receipt.job.errors.length > written.errors)
        events.push({ t: 'errors', items: receipt.job.errors.slice(written.errors) });
      const samePrefix = (length: number) => {
        for (let index = 0; index < length; index++)
          if (receipt.undo[index] !== written.undoSteps[index]) return false;
        return true;
      };
      if (receipt.undo.length >= written.undoSteps.length && samePrefix(written.undoSteps.length)) {
        if (receipt.undo.length > written.undoSteps.length)
          events.push({ t: 'undo', steps: receipt.undo.slice(written.undoSteps.length) });
      } else if (
        receipt.undo.length < written.undoSteps.length &&
        samePrefix(receipt.undo.length)
      ) {
        events.push({ t: 'undo-keep', count: receipt.undo.length });
      } else {
        events.push({ t: 'undo-set', undo: receipt.undo });
      }
      if (written.remote && JSON.stringify(receipt.remoteUndo ?? []) !== written.remoteUndo)
        events.push({ t: 'remote-undo', steps: receipt.remoteUndo ?? [] });
      const intentText = JSON.stringify(receipt.intent ?? null);
      if (intentText !== written.intent)
        events.push({ t: 'intent', intent: receipt.intent ?? null });
      if (!events.length) return;
      const schema = written.remote ? remoteEvent : event;
      const text = events.map((item) => JSON.stringify(schema.parse(item))).join('\n') + '\n';
      await this.append(written.file, text, durable);
      Object.assign(written, this.counts(receipt));
    });
  }
  /** Rewrites a finished job's log as one line, atomically. */
  compact(receipt: OperationReceipt): Promise<void> {
    return this.serial(async () => {
      const written = this.written.get(receipt.job.id);
      if (!written) return;
      await this.rewrite(written.file, written.sequence, receipt);
      Object.assign(written, this.counts(receipt));
    });
  }
  /** Replaces a log with one complete line, atomically. */
  private async rewrite(file: string, sequence: number, receipt: OperationReceipt): Promise<void> {
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      await this.writeCompact(temporary, sequence, receipt, 'wx');
      await rename(temporary, file);
      await syncDirectory(this.directory);
    } finally {
      await discardOwnTemporaryFile(temporary);
    }
  }
  /** Drops a job that left the bounded history; logs are private application data. */
  forget(id: string): Promise<void> {
    return this.serial(async () => {
      const written = this.written.get(id);
      if (!written) return;
      await removePrivateData(this.directory, written.file);
      this.written.delete(id);
    });
  }
  /** The one place log bytes reach disk; tests replace it to simulate failures. */
  protected async append(file: string, text: string, durable = true): Promise<void> {
    const handle = await open(file, 'a', 0o600);
    try {
      await handle.writeFile(text);
      if (durable) await handle.sync();
    } finally {
      await handle.close();
    }
  }
  private async writeCompact(
    file: string,
    sequence: number,
    receipt: OperationReceipt,
    flag: 'wx',
  ): Promise<void> {
    // a receipt with steps on a server is written as one, whatever name its file is given first
    const schema = receipt.remoteUndo === undefined ? event : remoteEvent;
    const text = JSON.stringify(schema.parse({ t: 'start', sequence, receipt })) + '\n';
    const handle = await open(file, flag, 0o600);
    try {
      await handle.writeFile(text);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await syncDirectory(this.directory);
  }
}
