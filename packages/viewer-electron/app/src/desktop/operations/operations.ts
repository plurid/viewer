import type { TemporalIdentity } from '@/domain/files/item-identity';
import {
  olderIdentityMessage,
  olderCreationMessage,
  readTemporalIdentity,
  missingTemporalEvidence,
  sameDevice,
  versionIdentity,
  matchesVersionIdentity,
} from '@/domain/files/item-identity';

import { journalFile, journalFolder } from '@/desktop/journal/location';
import { lstat, stat } from '@/desktop/files/stats';

import type { FileChange } from '@/domain/files/changes';
import type { NativeRenameFailure } from '@/desktop/native/macos-files';
import { isOfficeFormat } from '@/domain/previews/documents/layout';
import type { TrashOrigin } from '@/domain/files/trash';
import type { ObservedOperationLink } from '@/domain/files/relationships';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, mkdir, open, readFile, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import type {
  CollisionDecision,
  FileEntry,
  OperationJob,
  OperationKind,
  OperationProgress,
  OperationRequest,
} from '@/domain/contracts';
import { absolute, exists, validName, entry } from '@/desktop/files/filesystem';
import { sourceVersion, sameSourceVersion, type SourceVersion } from '@/domain/files/inspection';
import { macFiles, type TrashReceipt, type ReceiptAccess } from '@/desktop/native/macos-files';
import { addToArchive, createArchive, extractArchive } from './archive-jobs';
import { ArchivePasswords } from './archive-passwords';
import { archiveExtension } from '@/domain/operations/archives';
import { addableArchive, extractedName } from '@/domain/operations/extract';
import type { AdministratorCopy } from './administrator-copy';
import { unavailableAdministratorCopy } from './administrator-copy';
import type { DiskImageMaker } from './disk-images';
import { unavailableDiskImages } from './disk-images';
import { diskImageExtension, diskImageVolumeName } from '@/domain/operations/disk-images';
import {
  OperationLog,
  outputProof,
  outputEvidence,
  matchesOutputProof,
  outputProofLimit,
  type OperationReceipt,
} from './operation-journal';
import { reviewedSources } from './reviewed-sources';
import { inSystemTrash } from './trash-locations';
import { TrashOrigins } from './trash-origins';
import {
  verifyReviewedFile,
  type ReviewedFile,
  type ReviewedFileExpectation,
} from '@/desktop/native/reviewed-file';
import {
  agentOperation,
  requirePersonForRemoval,
  runQueuedOperation,
  type OperationActor,
} from './actor';
import { privateStage } from './staging';
import { renameExclusive } from './rename-exclusive';
import { keepMetadata } from '@/desktop/files/file-metadata';
import { MAX_TEXT_BYTES, textChangedCode } from '@/domain/editing/documents';
import { fileCoordination } from '@/desktop/files/file-coordination';
import { removeEmptyDirectory, unlinkVerified } from './removal';
import { ProtectedPaths } from '@/desktop/files/protected-paths';
import { convertibleExtensions, unavailableConverter, type ImageConverter } from './image-convert';
import {
  holds,
  sameItem,
  pinReplacement,
  unchanged,
  type Replaced,
} from '@/desktop/files/item-identity';
import { validateTransform, combinedTransform } from '@/domain/operations/transforms';
import type { TransformExecutor } from '@/desktop/transforms/transforms';
import type { OptimizationStatistics } from '@/domain/operations/optimization-target';
import type { CorrectionReport } from '@/domain/fabrication/plan';
import {
  aliasName,
  copyTree,
  createDeferredMetadata,
  keepBothName,
  numberedName,
  previousName,
  publish,
  syncDirectories,
  type CopyFingerprint,
  type TransferJob,
} from './file-transfer';
import { guardDestination, outputName, sameItemAt, singleOutput } from './destinations';
import { containsPath } from '@/desktop/files/containment';
import { canPause, isActiveJob } from '@/domain/operations/jobs';
import { PauseSwitch } from '@/domain/operations/pause';
import { errorMessage } from '@/domain/errors';
import { MAX_CLIPBOARD_IMAGE_BYTES, checkClipboardImageSize } from '@/domain/files/clipboard';
import { assertLocalPath } from '@/desktop/files/local-path';
import { hasRemoteLocationScheme, parseRemoteLocation, remoteName } from '@/domain/remote/location';
import type { RemoteOperationRequest, RemoteTransferRequest } from '@/domain/remote/contracts';
import { lostOnServer, transferRequestProblems, transferSide } from '@/domain/remote/transfer';
import { RemoteCopyFailure } from './remote-executor';
import { RemoteTransfers } from './remote-transfer';
import type { RemoteTransfersOptions, TransferHooks } from './remote-transfer';
import type { RemoteChange, RemoteExecutor } from './remote-executor';
import type { RemoteDecision, RemoteSteps } from './remote-replace';
import { remoteStepPlaces } from './operation-journal';
import type { RemoteUndoStep } from './operation-journal';

/** A request of a server folder's window as the job the queue runs for it. */
function remoteJob(
  request: Exclude<RemoteOperationRequest, RemoteTransferRequest>,
): OperationRequest {
  switch (request.type) {
    case 'rename':
      return { kind: 'rename', sources: [request.location], name: request.name };
    case 'trash':
    case 'duplicate':
      // an item inside a folder that is also chosen goes with that folder
      return {
        kind: request.type,
        sources: operationRoots([...new Set(request.locations)], path.posix),
      };
    case 'create-folder':
      return { kind: 'mkdir', sources: [], destination: request.location, name: request.name };
  }
}

function assertLocalDestinations(request: OperationRequest): void {
  if (request.destination) assertLocalPath(request.destination);
  if (request.reviewedDestination) assertLocalPath(request.reviewedDestination.path);
}

function assertLocalOperation(request: OperationRequest): void {
  request.sources.forEach(assertLocalPath);
  assertLocalDestinations(request);
  for (const files of [
    request.expectedSources,
    request.expectedContents,
    request.preparedTransforms,
  ])
    files?.forEach((file) => assertLocalPath(file.path));
}

interface UndoStep {
  from: string;
  to: string;
  identity: TemporalIdentity;
  modified: number;
  size: number;
  caseOnly?: boolean;
  remove?: boolean;
  proof?: string;
  proofVersion?: 2;
  proofSynthetic?: string[];
  proofBirthtime?: true;
  trash?: boolean;
  bookmark?: string;
  directory?: boolean;
}
class ReceiptFailure extends Error {}
export type { OperationActor } from './actor';
/** A volume without a Trash, as many network shares are. The native adapter reports it as ENOTSUP
 * (Foundation's NSFeatureUnsupportedError), and no other Trash failure carries that code. */
const withoutTrash = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOTSUP';
class NoTrash extends Error {
  readonly code = 'VIEWER_NO_TRASH';
}
interface Target {
  path: string;
  replaces?: Replaced;
}
interface Task {
  /** Encoded clipboard content stays out of operation receipts. */
  image?: Buffer;
  /** Publication commits a picture even if cancellation races the native rename's reply. */
  imagePublished?: boolean;
  reviewedFile?: ReviewedFile;
  reviews?: ReturnType<typeof reviewedSources>['checks'];
  /** Absent for the person's own. */
  actor?: OperationActor;
  job: OperationJob;
  request: OperationRequest;
  abort: AbortController;
  pause: PauseSwitch;
  decision?: (decision: CollisionDecision) => void;
  policy?: CollisionDecision;
  undo: UndoStep[];
  /** Present on a job that involves a server: its steps there, which Undo renames back. */
  remoteUndo?: RemoteUndoStep[];
  lastProgress: number;
  /** When a copy's intent last reached permanent storage (`checkpointCopy`). */
  copySynced?: number;
  intent?: OperationReceipt['intent'];
  /** The request Redo would start, pinned to the versions Undo restored. */
  redo?: OperationRequest;
  /** Runs as exclusive work rather than from the queue (a text save), counted once as pending. */
  exclusive?: boolean;
  /** Outputs too large for Undo to prove unchanged, so Undo leaves them. */
  unproven?: string[];
  /** Stopped because a record of another lane's job could not be saved: it fails, not cancels. */
  halted?: boolean;
  /**
   * What the job reads or changes on this Mac, with links followed (`macFootprint`): what decides
   * whether a copy or a move with a server runs beside the jobs of this Mac.
   */
  onMac?: MacFootprint;
}
/** How an item ended without failing: done, skipped at its collision prompt, or kept as it was
 * because an optimized candidate came out no smaller. */
type ItemOutcome = 'done' | 'skipped' | 'kept';
/** A job's failed items, by what the last one set out to change; an earlier one's intent when the
 * last failed before it had one. */
interface Failure {
  intent?: OperationReceipt['intent'];
}
type Statistics = OptimizationStatistics & { optimized: boolean };
/** What making an item's output did, for its Undo and its record. */
interface Made {
  /** The item itself moved within its volume, which Undo reverses; through a hidden intermediate
   * name when only the case of its name changed. */
  movedInPlace?: boolean;
  caseOnly?: boolean;
  statistics?: Statistics;
  /** What a corrected drawing measured before and after. */
  correction?: CorrectionReport;
}
/** What making an output resolves with: what was made, or `kept` when the original stays. */
type Produced = Made | 'kept';
/** An output made in a private stage beside its destination, then published there. */
interface Staged {
  prefix: string;
  /** Kept by the staged file: its extension picks a conversion's encoding. */
  extension?: string;
  replaced?: Replaced;
  /** Checked again inside the claim that publishes the output. */
  guard?: () => Promise<void>;
}
/** Kinds whose item makes a new output, which Undo moves to the Trash once proven unchanged. */
const creatingKinds: readonly OperationKind[] = [
  'copy',
  'transfer',
  'duplicate',
  'alias',
  'mkdir',
  'mkfile',
  'compress',
  'archive-add',
  'extract',
  'convert',
  'disk-image',
];
/** What a job says of the outputs Undo leaves, and what the person can do with them: each is a
 * new copy, its originals untouched. */
function unprovenNote(outputs: readonly string[], undoable: boolean): string {
  const limit = outputProofLimit.toLocaleString('en-US');
  if (outputs.length === 1) {
    const name = `“${path.basename(outputs[0]!)}”`;
    return undoable
      ? `Undo leaves out ${name}, which holds more than ${limit} items. Move it to the Trash to remove it.`
      : `Undo is not offered: ${name} holds more than ${limit} items. Move it to the Trash to remove it; the originals are unchanged.`;
  }
  const folders = `${outputs.length.toLocaleString('en-US')} folders`;
  return undoable
    ? `Undo leaves out ${folders} that hold more than ${limit} items each. Move them to the Trash to remove them.`
    : `Undo is not offered: ${folders} hold more than ${limit} items each. Move them to the Trash to remove them; the originals are unchanged.`;
}
const changedOnDisk = () =>
  Object.assign(
    new Error('The file changed on disk since it was opened. Reload it, or save over it.'),
    { code: textChangedCode },
  );
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

/** Selected ancestors carry their descendants; membership checks preserve source order. */
export function operationRoots(sources: readonly string[], paths = path): string[] {
  const selected = new Set(sources);
  return [...selected].filter((file) => {
    let parent = paths.dirname(file);
    while (parent !== file) {
      if (selected.has(parent)) return false;
      const next = paths.dirname(parent);
      if (next === parent) break;
      parent = next;
    }
    return true;
  });
}
/** A copy or a move between this Mac and a server, or between two servers. */
function crossesToServer({ request }: { request: OperationRequest }): boolean {
  return (
    (request.kind === 'copy' || request.kind === 'move') &&
    [...request.sources, request.destination ?? ''].some(hasRemoteLocationScheme)
  );
}
/** A path of this Mac with its links followed, as far as it is there yet. */
async function followed(file: string): Promise<string> {
  try {
    return await realpath(file);
  } catch {
    const parent = path.dirname(file);
    return parent === file ? file : path.join(await followed(parent), path.basename(file));
  }
}
interface MacFootprint extends MovedPaths {
  /** Its items, the folders they are in, and the folder it writes into. */
  all: string[];
}
/** The items a job names and the folder it writes into, in one spelling. */
interface MovedPaths {
  sources: string[];
  destination?: string;
}
/**
 * Whether work may go on beside a copy that stands still. The items being copied must stay as they
 * are, and the folder they go to where it is; anything else in the folders around them may change,
 * which is what a person pauses a long copy for. Each item is checked against its first reading
 * when the copy ends, and a name taken meanwhile is noticed before the copy gets it.
 */
function besideRest(rests: MovedPaths, work: MovedPaths): boolean {
  const { destination } = rests;
  const touches = (file: string) =>
    rests.sources.some((source) => containsPath(source, file) || containsPath(file, source)) ||
    (destination !== undefined && containsPath(file, destination));
  if (work.sources.some(touches)) return false;
  const into = work.destination;
  return into === undefined || !rests.sources.some((source) => containsPath(source, into));
}
/**
 * What a job reads or changes on this Mac, with links followed. Two spellings of one name are one, since this Mac's disk is
 * usually blind to case and to Unicode normalization: telling them apart could only let two jobs
 * run together that must not.
 */
async function macFootprint(request: OperationRequest): Promise<MacFootprint> {
  const local = (file: string) => !!file && !hasRemoteLocationScheme(file);
  const spelled = async (file: string) =>
    (await followed(file)).normalize('NFC').toLocaleLowerCase('en-US').replace(/\/+$/, '') || '/';
  const items = request.sources.filter(local);
  const [sources, folders, destination] = await Promise.all([
    Promise.all(items.map(spelled)),
    Promise.all([...new Set(items.map((file) => path.dirname(file)))].map(spelled)),
    local(request.destination ?? '') ? spelled(request.destination!) : undefined,
  ]);
  const all = [...sources, ...folders, ...(destination === undefined ? [] : [destination])];
  return { sources, destination, all: [...new Set(all)] };
}
/** The longest a small copy's record waits for its sync, in milliseconds. */
const copySyncInterval = 500;
/** A file this large has its copy's intent synced first: it costs little beside the copy. */
const largeCopyBytes = 16 * 1024 * 1024;

export class Operations {
  private tasks = new Map<string, Task>();
  private historyOrder = 0;
  /** Jobs whose state changed since their last durable record. */
  private dirty = new Set<Task>();
  private queue: Task[] = [];
  /** Whether the loop that starts queued jobs is running. */
  private running = false;
  /** A job came to a stop while that loop ran, so a job it passed over may start now. */
  private rested = false;
  private exclusiveQueue: Promise<void> = Promise.resolve();
  private stopped = false;
  private idle: (() => void)[] = [];
  /**
   * The queued jobs in progress, which quiesce waits for: at most one in each lane, this Mac's and
   * each server's. A job runs beside the jobs of other lanes (ADR 0007, as ADR 0023 amends it).
   */
  private actives = new Set<Task>();
  /** Exclusive work in progress, which quiesce waits for too. */
  private exclusiveActive = false;
  /** Exclusive work asked for and not finished: an Undo, a plan apply, a Trash restore. */
  private exclusivePending = 0;
  /** Passwords for archives, each held in memory until its job takes it. */
  readonly archivePasswords = new ArchivePasswords();
  /** Each job's Undo in progress, which a second Undo of it joins. */
  private undoing = new Map<string, Promise<void>>();
  private settled: (() => void)[] = [];
  private journal?: OperationLog;
  private readonly eventHistory?: string;
  private origins: TrashOrigins;
  private loaded?: Promise<void>;
  /** Runs the steps of a job on a server, in a build that has server connections. */
  private remote?: RemoteExecutor;
  /** Copies and moves between this Mac and a server, and between servers. */
  private transfers?: RemoteTransfers;
  constructor(
    private trash: (
      file: string,
      expected?: ReviewedFileExpectation,
    ) => Promise<void | TrashReceipt>,
    private changed: (job: OperationJob) => void,
    private progressed: (progress: OperationProgress) => void = () => {},
    private filesChanged: (changes: FileChange[]) => void = () => {},
    private access: (files: readonly string[]) => Promise<void> = async () => {},
    dataPath?: string,
    private receiptAccess: ReceiptAccess = async (_receipt, work) => work(),
    private notice: (message: string) => void = () => {},
    private protection = new ProtectedPaths(),
    private images: ImageConverter = unavailableConverter,
    private transforms?: TransformExecutor,
    private diskImages: DiskImageMaker = unavailableDiskImages,
    private administrator: AdministratorCopy = unavailableAdministratorCopy,
  ) {
    if (dataPath) {
      this.journal = new OperationLog(dataPath);
      this.eventHistory = absolute(journalFile(journalFolder(dataPath)));
    }
    this.origins = new TrashOrigins(dataPath, (message) => this.notice(message));
  }
  /** Server connections exist in this build: jobs on a server run through `executor`. */
  useRemote(executor: RemoteExecutor, transfers: Partial<RemoteTransfersOptions> = {}): void {
    this.remote = executor;
    this.transfers = new RemoteTransfers(executor, {
      access: (files) => this.access(files),
      ...transfers,
    });
  }
  load(): Promise<void> {
    // A transient read failure must not disable file operations until restart.
    return (this.loaded ??= this.restore().catch((error) => {
      this.loaded = undefined;
      throw error;
    }));
  }
  /** Unreadable records are renamed aside by the log, never deleted or replayed. */
  private async readJournal(): Promise<OperationReceipt[]> {
    if (!this.journal) return [];
    const { receipts, notices } = await this.journal.load();
    for (const notice of notices) this.notice(notice);
    return receipts;
  }
  private async restore(): Promise<void> {
    await this.origins.load();
    for (const receipt of await this.readJournal()) {
      if (this.tasks.has(receipt.job.id)) continue;
      const job = receipt.job;
      // A forward job clears its intent before its last record, so an intent beside a finished
      // status is an Undo's, whichever way the job itself ended (2026-10-20: only a completed
      // job's was recognised, and a cancelled job offered its interrupted Undo again).
      const interruptedUndo =
        !!receipt.intent && ['completed', 'failed', 'cancelled'].includes(job.status);
      if (receipt.intent || isActiveJob(job)) {
        delete job.dismissed;
        job.status = 'failed';
        job.collision = undefined;
        job.current = undefined;
        job.recovery = receipt.intent;
        job.errors.push({
          path: receipt.intent?.source || job.sources[0] || job.destination || '',
          message:
            'Interrupted operation. Completed items were kept. Review the recorded source, destination and any temporary transfer before retrying.',
        });
        job.errorCount = job.errors.length;
        // An interrupted Undo may already have moved or removed its current
        // item. Never replay that ambiguous receipt automatically.
        job.undoable = !interruptedUndo && (!!receipt.undo.length || !!receipt.remoteUndo?.length);
      }
      // Redo is offered only within the session that performed the Undo.
      delete job.redoable;
      // Legacy receipts arrive in journal order.
      this.historyOrder = Math.max(this.historyOrder, job.historyOrder ?? 0);
      this.updateHistory(job);
      const task: Task = {
        job,
        request: receipt.request,
        undo: receipt.undo,
        ...(receipt.remoteUndo ? { remoteUndo: receipt.remoteUndo } : {}),
        abort: new AbortController(),
        pause: this.pauseSwitch(),
        lastProgress: 0,
        // Once job.recovery holds an interrupted intent, clear it from the task so the next
        // checkpoint writes intent null and a later launch does not treat the job as an
        // interrupted Undo or append duplicate interruption errors.
        intent: undefined,
      };
      this.tasks.set(job.id, task);
      // An interrupted job's new status reaches its log with the next checkpoint.
      this.dirty.add(task);
    }
  }
  /** Transient collision prompts never survive a restart, so omit them from journaled receipts. */
  private receiptOf({ job, request, undo, remoteUndo, intent }: Task): OperationReceipt {
    const { collision: _collision, paused: _paused, ...persisted } = job;
    return { job: persisted, request, undo, ...(remoteUndo ? { remoteUndo } : {}), intent };
  }
  /**
   * Records `task` and every job that changed since the last checkpoint, so a job is journaled
   * however many others are queued. Each appends only what changed. An intent is synced before the
   * change it covers. After an item, only what is done is recorded, unsynced: the next intent's
   * sync carries it, and if power fails first the item reads as interrupted, which recovery
   * reports without touching any file.
   */
  private checkpoint(task?: Task, durable = true): Promise<void> {
    const journal = this.journal;
    if (task) this.dirty.add(task);
    const changed = [...this.dirty];
    this.dirty.clear();
    if (!journal) return Promise.resolve();
    return Promise.all(changed.map((item) => journal.record(this.receiptOf(item), durable)))
      .then(() => {})
      .catch((error) => {
        throw new ReceiptFailure(errorMessage(error));
      });
  }
  /**
   * Records the intent of a copy that replaces nothing, before it starts. A sync takes about 4 ms
   * (F_FULLFSYNC), half of a small file's copy, so small files share one every `copySyncInterval`.
   * The original stays and nothing is overwritten: if power fails in between, the record can miss
   * the last small copies, and no file is lost. The first copy of a job, a folder and a large
   * file always sync, so partial content worth finding is named in the record. If only Viewer
   * ends, nothing is missed: the system already has the record.
   */
  private async checkpointCopy(task: Task, source: string): Promise<void> {
    const now = performance.now();
    const info = await lstat(source);
    const small = !info.isDirectory() && info.size < largeCopyBytes;
    const recent = task.copySynced !== undefined && now - task.copySynced < copySyncInterval;
    const durable = !small || !recent;
    await this.checkpoint(task, durable);
    if (durable) task.copySynced = now;
  }
  /** A finished job's log becomes one line; the uncompacted log stays valid on failure. */
  private async compact(task: Task): Promise<void> {
    await this.journal?.compact(this.receiptOf(task)).catch(() => {});
  }
  all(): OperationJob[] {
    return [...this.tasks.values()].map((task) => structuredClone(task.job));
  }
  /** The exact output the operation recorded, still unchanged; callers receive no Undo authority. */
  async matchesOutput(id: string, file: string): Promise<boolean> {
    assertLocalPath(file);
    await this.load();
    const task = this.tasks.get(id);
    const step = task?.undo.find((item) => item.from === file && item.remove && item.proof);
    if (!step || task?.job.status !== 'completed') return false;
    await this.access([file]);
    const current = await lstat(file).catch(() => undefined);
    if (
      !current ||
      current.isSymbolicLink() ||
      !matchesVersionIdentity(current, step.identity) ||
      current.mtimeMs !== step.modified ||
      current.size !== step.size
    )
      return false;
    return (
      await matchesOutputProof(
        file,
        step.proof!,
        step.proofVersion,
        step.proofSynthetic,
        step.proofBirthtime,
      )
    ).matches;
  }
  /** Clearing finished notifications preserves receipts, recovery paths and Undo. */
  async dismiss(ids: readonly string[]): Promise<void> {
    await this.load();
    for (const id of new Set(ids)) {
      const task = this.tasks.get(id);
      if (!task || isActiveJob(task.job) || task.job.dismissed || this.undoing.has(id)) continue;
      task.job.dismissed = true;
      this.emit(task);
    }
    await this.checkpoint();
  }
  /** Exact native Trash receipts only; a filename alone never proves an origin. */
  async trashOrigins(): Promise<TrashOrigin[]> {
    await this.load();
    const byFile = new Map<string, TrashOrigin>();
    for (const origin of await this.origins.list())
      byFile.set(origin.file.normalize('NFC'), origin);
    for (const task of this.tasks.values()) {
      for (const step of task.undo) {
        if (!step.trash || !path.isAbsolute(step.to)) continue;
        byFile.set(step.from.normalize('NFC'), {
          file: step.from,
          originalPath: step.to,
          identity: step.identity,
          modified: step.modified,
          size: step.size,
        });
      }
    }
    return [...byFile.values()];
  }
  /** Minimal durable provenance; bookmarks, staging paths and Undo internals stay private. */
  observedLinks(): ObservedOperationLink[] {
    const result: ObservedOperationLink[] = [];
    for (const task of [...this.tasks.values()].slice(-100).toReversed()) {
      const sources = new Map(
        task.request.expectedSources?.map((source) => [source.path, source.version]) ?? [],
      );
      const targets = new Map(task.undo.map((step) => [step.from, step]));
      for (let index = task.job.completed.length - 1; index >= 0; index--) {
        const item = task.job.completed[index];
        if (!item?.source || !item.destination || item.source === item.destination) continue;
        const source = sources.get(item.source),
          target = targets.get(item.destination);
        result.push({
          id: task.job.id + ':' + index,
          revision: task.job.revision,
          kind: task.job.kind,
          source: item.source,
          destination: item.destination,
          ...(source ? { sourceVersion: source } : {}),
          ...(target
            ? {
                targetVersion: {
                  identity: target.identity,
                  modified: target.modified,
                  size: target.size,
                },
              }
            : {}),
        });
        if (result.length === 2000) return result.reverse();
      }
    }
    return result.reverse();
  }
  start(request: OperationRequest, actor: OperationActor = 'person'): string {
    if (request.kind === 'trash' && (actor === 'agent' || agentOperation())) {
      assertLocalOperation(request);
      throw new Error('Agents need a separate Trash review for these paths.');
    }
    return this.startOperation(request, false, undefined, actor);
  }

  /**
   * Starts a job on a server. Only the person's server folder window reaches this: `start` refuses
   * every server location, so no plan, paste, automation or agent request can name one. The job
   * joins the one queue and history, and its record is kept apart from local ones.
   */
  startRemote(request: RemoteOperationRequest): string {
    if (agentOperation())
      throw Object.assign(
        new Error('Server folders are available only to the person using Viewer.'),
        { code: 'VIEWER_REMOTE_AGENT_REFUSED' },
      );
    if (!this.remote)
      throw Object.assign(new Error('Server connections are not available in this build.'), {
        code: 'VIEWER_REMOTE_DISABLED',
      });
    if (this.stopped) throw new Error('The file operation queue has closed.');
    if (request.type === 'copy' || request.type === 'move') return this.startTransfer(request);
    if ('locations' in request) request.locations.forEach(parseRemoteLocation);
    else {
      parseRemoteLocation(request.location);
      remoteName.parse(request.name);
    }
    this.endRedo();
    const job = remoteJob(request);
    const task = this.add(job, job.sources.length || 1);
    task.remoteUndo = [];
    this.queue.push(task);
    void this.run();
    return task.job.id;
  }

  /**
   * A copy or a move between this Mac and a server, or between servers or folders of one. Its items
   * are on one side, and at least one side is a server; a selected item inside another selected
   * one goes with it. Like every job on a server, it is the person's own.
   */
  private startTransfer(request: RemoteTransferRequest): string {
    const refuse = (message: string) =>
      Object.assign(new Error(message), { code: 'VIEWER_REMOTE_TRANSFER_REFUSED' });
    const from = new Set(request.sources.map(transferSide));
    if (from.size !== 1) throw refuse(transferRequestProblems.sides);
    const mac = from.has('mac');
    if (mac && transferSide(request.destination) === 'mac')
      throw refuse(transferRequestProblems.local);
    const place = (file: string) => {
      if (!hasRemoteLocationScheme(file)) return absolute(file);
      parseRemoteLocation(file);
      return file;
    };
    const sources = operationRoots(
      [...new Set(request.sources.map(place))],
      mac ? path : path.posix,
    );
    this.endRedo();
    const task = this.add(
      { kind: request.type, sources, destination: place(request.destination) },
      sources.length,
    );
    task.remoteUndo = [];
    this.queue.push(task);
    void this.run();
    return task.job.id;
  }

  /** Only the desktop review service supplies the captured entries and folder proofs. */
  trashAfterAgentReview(
    selection: readonly FileEntry[],
    contents: ReadonlyMap<string, string>,
  ): string {
    if (
      !selection.length ||
      selection.some((item) => item.kind === 'directory' && !contents.get(item.path))
    )
      throw new Error('Review the exact items and folder contents before moving them to Trash.');
    return this.startOperation(
      {
        kind: 'trash',
        sources: selection.map((item) => item.path),
        expectedSources: selection.map((item) => ({
          path: item.path,
          version: sourceVersion(item),
        })),
        expectedContents: [...contents].map(([path, proof]) => ({ path, proof })),
      },
      false,
      undefined,
      'agent',
    );
  }

  /** A native review pins one file through queueing, coordination and the OS Trash adapter. */
  async trashReviewedFile(reviewed: ReviewedFile): Promise<void> {
    requirePersonForRemoval();
    const id = this.startOperation(
      {
        kind: 'trash',
        sources: [reviewed.path],
        expectedSources: [{ path: reviewed.path, version: reviewed.version }],
      },
      false,
      reviewed,
    );
    const task = this.tasks.get(id)!;
    while (isActiveJob(task.job)) await new Promise<void>((resolve) => this.settled.push(resolve));
    if (task.job.status !== 'completed')
      throw new Error(task.job.errors[0]?.message || 'The reviewed file was preserved.');
  }

  createImage(destination: string, png: Buffer, actor: OperationActor = 'person'): string {
    return this.createFile(destination, 'Pasted image.png', png, actor);
  }
  /**
   * A new file from bytes made in the desktop, such as a pasted picture or a generated code:
   * written in a private stage and published under a free name, with Undo. The bytes are not kept
   * in the journal, so the job has no Redo.
   */
  createFile(
    destination: string,
    name: string,
    bytes: Buffer,
    actor: OperationActor = 'person',
  ): string {
    checkClipboardImageSize(bytes.length);
    // Two maximum-size pictures bound queued memory while allowing a second paste behind work.
    const retained = [...this.tasks.values()].reduce(
      (held, task) => held + (task.image?.length ?? 0),
      0,
    );
    if (retained + bytes.length > 2 * MAX_CLIPBOARD_IMAGE_BYTES)
      throw new Error('Wait for a picture paste to finish or cancel one before pasting another.');
    return this.startOperation(
      { kind: 'mkfile', sources: [], destination, name },
      false,
      undefined,
      actor,
      bytes,
    );
  }

  private startOperation(
    request: OperationRequest,
    redo = false,
    reviewedFile?: ReviewedFile,
    actor: OperationActor = 'person',
    image?: Buffer,
  ): string {
    assertLocalOperation(request);
    if (reviewedFile) assertLocalPath(reviewedFile.path);
    if (this.stopped) throw new Error('The file operation queue has closed.');
    if (request.imageBytes !== undefined)
      throw new Error('Paste a picture from the clipboard to create an image file.');
    if (
      request.kind === 'rewrite' ||
      request.textSHA256 !== undefined ||
      request.textBytes !== undefined
    )
      throw new Error('Save text from its editor: a save is not an ordinary file operation.');
    if (!redo) this.endRedo();
    if (request.kind === 'alias' && process.platform !== 'darwin')
      throw new Error('Finder aliases require macOS.');
    const sources = [...new Set(request.sources.map(absolute))];
    // A selected descendant is already carried by its selected parent.
    const roots = operationRoots(sources);
    if (request.destination) request = { ...request, destination: absolute(request.destination) };
    const { normalized, checks } = reviewedSources(request, roots);
    request = normalized;
    if (
      request.reviewedDestination &&
      absolute(request.reviewedDestination.path) !== request.destination
    )
      throw new Error('The reviewed output folder no longer matches this operation.');
    if (request.name !== undefined) validName(request.name);
    if (request.name && ['copy', 'move', 'transfer'].includes(request.kind) && roots.length !== 1)
      throw new Error('A destination name requires a single source.');
    if (
      [
        'copy',
        'move',
        'transfer',
        'mkdir',
        'mkfile',
        'compress',
        'archive-add',
        'extract',
        'disk-image',
        'admin-copy',
      ].includes(request.kind) &&
      !request.destination
    )
      throw new Error('Choose a destination folder.');
    if (request.kind === 'admin-copy') {
      if (actor === 'agent' || agentOperation())
        throw new Error('Only a person can copy as administrator.');
      if (!this.administrator.available())
        throw new Error('This build of Viewer can’t copy as administrator.');
    }
    if (request.imageFormat !== undefined && request.kind !== 'disk-image')
      throw new Error('Only a disk image has an image format.');
    if (request.kind === 'disk-image') {
      // Nothing an agent proposes makes one: it is the person's own command and dialog.
      if (actor === 'agent' || agentOperation())
        throw new Error('Only a person can make a disk image.');
      if (process.platform !== 'darwin') throw new Error('Disk images are made on macOS.');
      if (roots.length !== 1) throw new Error('Make a disk image from one folder at a time.');
      if (!request.name || !request.name.toLowerCase().endsWith(diskImageExtension))
        throw new Error('Enter a disk image name that ends in .dmg.');
      if (!request.imageFormat) throw new Error('Choose a disk image format.');
    }
    if (!['mkdir', 'mkfile'].includes(request.kind) && !roots.length)
      throw new Error('Select at least one file.');
    if (request.kind === 'rename' && (roots.length !== 1 || !request.name))
      throw new Error('Rename one file at a time.');
    if (request.kind === 'mkdir' && !request.name) throw new Error('Enter a folder name.');
    if (request.kind === 'mkfile' && !request.name) throw new Error('Enter a file name.');
    if (request.archiveFormat !== undefined && request.kind !== 'compress')
      throw new Error('Only a new archive has an archive format.');
    if (request.kind === 'compress') {
      const ending = archiveExtension(request.archiveFormat ?? 'zip');
      if (!request.name || !request.name.toLowerCase().endsWith(ending))
        throw new Error(`Enter an archive name that ends in ${ending}.`);
    }
    if (request.kind === 'archive-add') {
      // the archive as it was goes to the Trash, which only a person decides
      if (actor === 'agent' || agentOperation())
        throw new Error('Only a person can add files to an archive.');
      if (!request.name || !addableArchive(request.name))
        throw new Error('Files can be added to a ZIP or a 7-Zip archive.');
    }
    if (request.passwordTicket !== undefined) {
      if (actor === 'agent' || agentOperation())
        throw new Error('Only a person can give an archive’s password.');
      if (request.kind !== 'compress' && (request.kind !== 'extract' || roots.length !== 1))
        throw new Error('A password is for one archive at a time.');
    }
    if (request.kind === 'convert') {
      if (request.transform) {
        if (!this.transforms) throw new Error('This build of Viewer can’t convert files.');
        if (request.conversion) throw new Error('Choose one conversion plan.');
        request.transform = validateTransform(request.transform, roots.length);
        if (combinedTransform(request.transform) && (!request.destination || !request.name))
          throw new Error('Choose a destination folder and output name.');
      } else {
        if (!request.conversion) throw new Error('Choose an image quick action.');
        if (request.conversion === 'office-pdf') {
          if (roots.some((file) => !isOfficeFormat(path.extname(file).slice(1).toLowerCase())))
            throw new Error(
              'PDF copies are made from Word, Excel, PowerPoint and OpenDocument files.',
            );
        } else if (
          roots.some(
            (file) => !convertibleExtensions.has(path.extname(file).slice(1).toLowerCase()),
          )
        )
          throw new Error('Quick actions work on JPEG, PNG, TIFF, HEIC, GIF, BMP and WebP images.');
        if (
          request.conversion === 'pdf' &&
          (!request.destination || !request.name?.toLowerCase().endsWith('.pdf'))
        )
          throw new Error('Choose a folder and a PDF name.');
      }
    }
    // A PDF is one output from every source; other conversions create one file per image.
    const task = this.add(
      { ...request, sources: roots, ...(image ? { imageBytes: image.length } : {}) },
      singleOutput(request) ? 1 : roots.length,
    );
    task.reviews = checks;
    task.image = image;
    task.reviewedFile = reviewedFile;
    if (actor === 'agent' || agentOperation()) task.actor = 'agent';
    this.queue.push(task);
    void this.run();
    return task.job.id;
  }
  /** A new operation ends earlier Redo offers, as in other applications. */
  private endRedo(): void {
    for (const task of this.tasks.values())
      if (task.redo) {
        task.redo = undefined;
        task.job.redoable = false;
        this.emit(task);
      }
  }
  /** A job for `request`, announced and kept with the history. */
  private add(request: OperationRequest, itemsTotal: number): Task {
    const job: OperationJob = {
      id: randomUUID(),
      revision: 0,
      kind: request.kind,
      status: 'queued',
      sources: request.sources,
      destination: request.destination,
      bytesDone: 0,
      bytesTotal: 0,
      itemsDone: 0,
      itemsTotal,
      completed: [],
      errors: [],
      errorCount: 0,
      undoable: false,
    };
    const task: Task = {
      job,
      request,
      abort: new AbortController(),
      pause: this.pauseSwitch(),
      undo: [],
      lastProgress: 0,
    };
    this.tasks.set(job.id, task);
    this.emit(task);
    // Completed history is bounded on its own: a large queued batch must not discard
    // earlier Undo receipts, and pending work, including collision decisions, is never dropped.
    if (this.tasks.size > 100) {
      const finished = (old: Task) => ['completed', 'failed', 'cancelled'].includes(old.job.status);
      let retained = [...this.tasks.values()].filter(finished).length;
      const evictedOrigins: TrashOrigin[] = [];
      for (const [id, old] of this.tasks) {
        if (retained <= 100) break;
        if (!finished(old)) continue;
        for (const step of old.undo) {
          if (!step.trash || !path.isAbsolute(step.to)) continue;
          evictedOrigins.push({
            file: step.from,
            originalPath: step.to,
            identity: step.identity,
            modified: step.modified,
            size: step.size,
          });
        }
        this.tasks.delete(id);
        this.dirty.delete(old);
        retained--;
        void this.journal?.forget(id).catch(() => {});
      }
      if (evictedOrigins.length) {
        void this.origins.record(evictedOrigins).catch((error: unknown) => {
          this.notice(`Trash original locations couldn’t be saved: ${errorMessage(error)}`);
        });
      }
    }
    return task;
  }
  /**
   * Saving text. Writes `text` to `file` as a job of its own: over the version that was
   * read (`expected`), which goes to the Trash with an Undo step, as Replace does; or, with none, to a
   * new file, created exclusively. It runs as exclusive work, beside a job waiting at its prompt when
   * that job leaves the file alone. The text is never journaled, only its hash and length, so a save
   * is not offered for Redo.
   */
  async writeText(
    file: string,
    text: string,
    expected?: { version: SourceVersion; sha256?: string },
  ): Promise<OperationJob> {
    requirePersonForRemoval();
    if (this.stopped) throw new Error('The file operation queue has closed.');
    file = absolute(file);
    const bytes = Buffer.from(text, 'utf8');
    if (bytes.length > MAX_TEXT_BYTES)
      throw new Error('Text over 4 MiB is saved from another app; Viewer edits up to 4 MiB.');
    const folder = path.dirname(file);
    const request: OperationRequest = {
      ...(expected
        ? {
            kind: 'rewrite' as const,
            sources: [file],
            expectedSources: [{ path: file, version: expected.version }],
          }
        : { kind: 'mkfile' as const, sources: [], destination: folder, name: path.basename(file) }),
      textSHA256: sha256(bytes),
      textBytes: bytes.length,
    };
    if (request.name !== undefined) validName(request.name);
    await this.load();
    this.endRedo();
    const task = this.add(request, 1);
    task.exclusive = true;
    const { job } = task;
    let failure: unknown;
    await this.exclusive(
      async () => {
        job.status = 'running';
        job.current = file;
        this.emit(task);
        let stage: Awaited<ReturnType<typeof privateStage>> | undefined;
        try {
          this.check(task);
          if (expected) {
            await this.access([file, folder]);
            const existing = await lstat(file);
            if (existing.isSymbolicLink())
              throw new Error('This is a symbolic link: save to the file it points to.');
            if (!existing.isFile()) throw new Error('Only a regular file can be saved over.');
            if (!sameSourceVersion(expected.version, sourceVersion(await entry(file))))
              throw changedOnDisk();
            if (expected.sha256 && sha256(await readFile(file)) !== expected.sha256)
              throw changedOnDisk();
            stage = await privateStage(folder, '.viewer-save-', this.trash);
            task.intent = { source: file, destination: file, staging: stage.file };
            await this.checkpoint(task);
            const output = await open(stage.file, 'wx', 0o600);
            try {
              await output.writeFile(bytes);
              await keepMetadata(file, output);
              await output.sync();
            } finally {
              await output.close();
            }
            this.check(task);
            // the version read goes to the Trash, pinned to what was checked above
            await this.publishReplacing(task, stage.file, file, pinReplacement(existing));
          } else {
            await this.access([file]);
            task.intent = { source: '', destination: file };
            await this.checkpoint(task);
            await fileCoordination.run(
              [{ path: file, mode: 'write' }],
              async (signal) => {
                signal?.throwIfAborted();
                this.check(task);
                const actual = fileCoordination.path(file);
                await this.access([actual]);
                // Exclusive creation: an item that appeared meanwhile is never touched.
                const output = await open(actual, 'wx', 0o644).catch(
                  (error: NodeJS.ErrnoException) => {
                    if (error.code === 'EEXIST')
                      throw new Error(
                        `${path.basename(file)} already exists. Choose another name.`,
                      );
                    throw error;
                  },
                );
                try {
                  await output.writeFile(bytes);
                  await output.sync();
                } finally {
                  await output.close();
                }
              },
              task.abort.signal,
            );
          }
          // Undo moves the saved version to the Trash, then puts back the one it replaced.
          const evidence = await outputEvidence(file);
          const { proof, proofVersion, proofSynthetic, proofBirthtime } = evidence;
          if (proof) {
            const info = await lstat(file);
            task.undo.push({
              from: file,
              to: '',
              remove: true,
              proof,
              ...(proofVersion === 2 ? { proofVersion } : {}),
              ...(proofSynthetic ? { proofSynthetic } : {}),
              ...(proofBirthtime ? { proofBirthtime } : {}),
              identity: versionIdentity(info),
              modified: info.mtimeMs,
              size: info.size,
            });
          }
          job.completed.push({ source: expected ? file : '', destination: file });
          task.intent = undefined;
        } catch (error) {
          failure = error;
          job.errors.push({ path: file, message: errorMessage(error).slice(0, 4000) });
        } finally {
          if (stage) await this.disposeStage(task, stage);
        }
        job.itemsDone = 1;
        job.status = task.abort.signal.aborted ? 'cancelled' : failure ? 'failed' : 'completed';
        job.undoable = !!task.undo.length;
        job.current = undefined;
        if (task.intent) job.recovery = task.intent;
        task.intent = undefined;
        this.emit(task);
        await this.checkpoint(task);
        await this.compact(task);
      },
      () => [file],
    );
    if (failure) throw failure;
    return structuredClone(job);
  }
  cancel(id: string): void {
    const task = this.tasks.get(id);
    if (!task || ['completed', 'failed', 'cancelled'].includes(task.job.status)) return;
    if (task.imagePublished) return;
    task.abort.abort();
    task.image = undefined;
    if (task.request.imageBytes !== undefined && task.job.status === 'queued') {
      const index = this.queue.indexOf(task);
      if (index >= 0) this.queue.splice(index, 1);
      task.job.status = 'cancelled';
      this.emit(task);
      // The running job must keep ownership of its pending receipt and any failure saving it.
      this.dirty.delete(task);
      void this.journal?.record(this.receiptOf(task)).catch((error: unknown) => {
        // This job touched no files; its failed cancellation record cannot fail unrelated work.
        task.job.errors.push({
          path: task.job.destination || '',
          message: 'Viewer couldn’t record the canceled picture. ' + errorMessage(error),
        });
        this.emit(task);
        // Retrying this failed record from another job's checkpoint would fail that job too.
        this.dirty.delete(task);
      });
    }
    task.decision?.('cancel');
  }
  /**
   * Holds a copy or a move where it is, between two blocks, or lets it go on. While it stands still
   * the work that leaves its items alone runs beside it (`besideRest`); it goes on once exclusive
   * work in progress has ended.
   */
  async pause(id: string, paused: boolean): Promise<void> {
    const task = this.tasks.get(id);
    if (!task || !canPause(task.job)) return;
    if (!paused)
      while (this.exclusiveActive) await new Promise<void>((resolve) => this.settled.push(resolve));
    // it may have ended meanwhile, or another window may have answered first
    if (!canPause(task.job) || task.pause.paused === paused) return;
    task.pause.set(paused);
    if (paused) task.job.paused = true;
    else delete task.job.paused;
    this.emit(task);
  }
  private pauseSwitch(): PauseSwitch {
    return new PauseSwitch(() => {
      this.rested = true;
      this.settle();
      void this.run();
    });
  }
  async quiesce(root: string): Promise<void> {
    // Stopping work is always safe, so other case and Unicode spellings match too.
    const key = (file: string) => file.normalize('NFC').toLocaleLowerCase('en-US');
    const base = key(root.replace(/[\\/]$/, ''));
    const related = (file: string) => key(file) === base || key(file).startsWith(base + path.sep);
    const involves = (task: Task) =>
      task.request.sources.some(related) ||
      (!!task.request.destination && related(task.request.destination));
    for (const task of this.tasks.values()) if (involves(task)) this.cancel(task.job.id);
    // Cancelled work that has not started touches nothing (each item checks its abort first), and
    // an unrelated job keeps to its own paths, even while its collision prompt is open: only a
    // related job in progress, and exclusive work, are waited for. Waiting for the whole queue
    // held an Eject or a revoke behind any unanswered prompt.
    while (this.exclusiveActive || [...this.actives].some(involves))
      await new Promise<void>((resolve) => this.settled.push(resolve));
  }
  /** Wakes quiesce whenever the work in progress changes. */
  private settle(): void {
    for (const resolve of this.settled.splice(0)) resolve();
  }
  /**
   * Whether exclusive work over `footprint` may run while the jobs in progress wait at their
   * prompts or are paused: every one of them, in every lane, since a job at work in any lane keeps
   * it waiting.
   */
  private besidePrompt(footprint: string[]): boolean {
    const actives = [...this.actives];
    if (
      this.exclusiveActive ||
      !actives.length ||
      actives.some(
        (task) => !task.pause.resting && (!task.decision || task.job.status !== 'collision'),
      )
    )
      return false;
    // Waiting is always safe, so other case and Unicode spellings match too, as in quiesce.
    const key = (file: string) =>
      file
        .normalize('NFC')
        .toLocaleLowerCase('en-US')
        .replace(/[\\/]+$/, '');
    const own = footprint.filter(Boolean).map(key);
    const related = (file: string) => {
      const other = key(file);
      return own.some(
        (mine) =>
          mine === other || mine.startsWith(other + path.sep) || other.startsWith(mine + path.sep),
      );
    };
    return [...actives, ...this.queue].every((task) => {
      if (!task.pause.resting) return !this.footprint(task).some(related);
      const { sources, destination } = task.request;
      const rests = {
        sources: sources.map(key),
        destination: destination === undefined ? undefined : key(destination),
      };
      return besideRest(rests, { sources: own });
    });
  }
  /** Whether a lane has a job in progress, or the loop that starts them is running. */
  private busy(): boolean {
    return this.running || this.actives.size > 0;
  }
  /**
   * The lanes a job runs in: this Mac's for its paths here, and one for each server it names. Two
   * jobs that share no lane share no source, so neither reads or changes what the other does.
   */
  private lanesOf({ request }: Task): string[] {
    const lanes = new Set<string>();
    for (const file of [...request.sources, request.destination ?? ''])
      if (file)
        lanes.add(
          hasRemoteLocationScheme(file)
            ? 'server:' + parseRemoteLocation(file).connectionID
            : 'mac',
        );
    return lanes.size ? [...lanes] : ['mac'];
  }
  /**
   * The first queued job that may start now: it is in the way of no job in progress, nor of a job
   * queued before it (`inTheWay`), so jobs that share what they change keep the order they were
   * asked in.
   */
  private startable(): Task | undefined {
    const before = [...this.actives];
    for (const task of this.queue) {
      if (!before.some((other) => this.inTheWay(task, other))) return task;
      before.push(task);
    }
    return undefined;
  }
  /**
   * Whether two jobs must run one after the other. The jobs of a server keep one order, and so do
   * the jobs of this Mac. A copy or a move between this Mac and a server shares this Mac's lane only
   * by what it reads and changes here (`onMac`): when nothing of one job's is, holds or sits inside
   * anything of the other's, the two run side by side. Beside a job that stands still, paused, only
   * its own items and the folder they go to count. Not yet known counts as shared.
   */
  private inTheWay(one: Task, other: Task): boolean {
    const lanes = this.lanesOf(other);
    const shared = this.lanesOf(one).filter((lane) => lanes.includes(lane));
    if (!shared.length) return false;
    if (shared.some((lane) => lane !== 'mac')) return true;
    const mine = one.onMac;
    const theirs = other.onMac;
    if (other.pause.resting) return !mine || !theirs || !besideRest(theirs, mine);
    if (!crossesToServer(one) && !crossesToServer(other)) return true;
    if (!mine || !theirs) return true;
    return mine.all.some((file) =>
      theirs.all.some((their) => containsPath(their, file) || containsPath(file, their)),
    );
  }
  /** Learns what each job in progress or queued reads or changes on this Mac, once per job. */
  private async learnFootprints(): Promise<void> {
    for (const task of [...this.actives, ...this.queue])
      if (!task.onMac && this.lanesOf(task).includes('mac'))
        task.onMac = await macFootprint(task.request);
  }
  /** What a job reads or changes: its sources and destination, the folder a rename, duplicate,
   * alias or conversion writes into, and the paths its prompt asks about. */
  private footprint({ request, job }: Task): string[] {
    const besideSources = ['rename', 'duplicate', 'alias', 'convert'].includes(request.kind);
    return [
      ...request.sources,
      ...(besideSources ? request.sources.map((file) => path.dirname(file)) : []),
      request.destination ?? '',
      job.collision?.source ?? '',
      job.collision?.destination ?? '',
    ].filter(Boolean);
  }
  /** An item put back from the Trash takes its Trash step with it, so Undo is no longer offered
   * for it and the Trash stops showing it as Viewer's (2026-10-20: Undo stayed offered and
   * failed with a raw ENOENT). */
  async trashRestored(file: string): Promise<void> {
    const key = (value: string) => value.normalize('NFC');
    for (const task of this.tasks.values()) {
      const kept = task.undo.filter((step) => !(step.trash && key(step.from) === key(file)));
      if (kept.length === task.undo.length) continue;
      task.undo = kept;
      if (['completed', 'failed', 'cancelled'].includes(task.job.status))
        task.job.undoable = !!kept.length;
      this.emit(task);
      await this.checkpoint(task);
    }
    await this.origins.remove([file]).catch((error: unknown) => {
      this.notice(`Trash original locations couldn’t be updated: ${errorMessage(error)}`);
    });
  }
  resolve(id: string, decision: CollisionDecision, applyAll: boolean, revision: number): void {
    requirePersonForRemoval();
    const task = this.tasks.get(id);
    if (!task?.decision || task.job.revision !== revision || !task.job.collision)
      throw new Error('This conflict has already been resolved.');
    // Consume the prompt before waking the queue. A second window can answer in the same turn.
    const respond = task.decision;
    task.decision = undefined;
    if (applyAll) task.policy = decision;
    respond(decision);
  }
  /** What Quit would cancel: queued, running and prompting jobs, and exclusive work. */
  pendingCount(): number {
    let jobs = 0;
    for (const { job, exclusive } of this.tasks.values())
      if (
        !exclusive &&
        (job.status === 'queued' || job.status === 'running' || job.status === 'collision')
      )
        jobs++;
    return jobs + this.exclusivePending;
  }
  /** Resolves once nothing is pending; a job waiting at its prompt waits for its answer. */
  async drained(): Promise<void> {
    // whoever waits for the jobs to end wants the paused ones to go on
    for (const { job } of this.tasks.values()) if (job.paused) await this.pause(job.id, false);
    while (this.pendingCount() > 0) await new Promise<void>((resolve) => this.idle.push(resolve));
  }
  async close(): Promise<void> {
    this.stopped = true;
    for (const task of this.tasks.values()) this.cancel(task.job.id);
    // a loop: a wake-up from finished exclusive work can come while the queue runs on
    while (this.busy() || this.exclusiveActive)
      await new Promise<void>((resolve) => this.idle.push(resolve));
    await this.journal?.flush();
    await this.origins.close();
  }
  undo(id: string): Promise<void> {
    requirePersonForRemoval();
    // a second ⌘Z while the first Undo waits would fail: the job is no longer undoable once it ran
    let undoing = this.undoing.get(id);
    if (!undoing) {
      undoing = this.load()
        .then(() =>
          this.exclusive(
            async () => this.undoTask(id),
            () => {
              const task = this.tasks.get(id);
              return [
                ...(task?.undo ?? []).flatMap((step) => [step.from, step.to]),
                ...(task?.remoteUndo ?? []).flatMap(remoteStepPlaces),
              ];
            },
          ),
        )
        .finally(() => this.undoing.delete(id));
      this.undoing.set(id, undoing);
    }
    return undoing;
  }
  private async undoTask(id: string): Promise<void> {
    const task = this.tasks.get(id);
    if (!task?.job.undoable) throw new Error('This operation cannot be undone.');
    if (task.remoteUndo) return this.undoRemoteTask(task);
    assertLocalOperation(task.request);
    await this.checkLocalUndo(task);
    await this.undoLocalSteps(task);
    task.job.undoable = false;
    delete task.job.historyOrder;
    // Redo may only act on the very items Undo put back.
    const expectedSources: NonNullable<OperationRequest['expectedSources']> = [];
    for (const file of task.request.sources)
      try {
        expectedSources.push({ path: file, version: sourceVersion(await entry(file)) });
      } catch {
        // A source that is absent after Undo (a created output) needs no pin.
      }
    // An agent approval's contents pins are not carried over: Redo is the person's own, pinned to
    // what Undo put back. A save kept no text to write again.
    // Nor is a password kept: its ticket was good for one job.
    if (
      task.request.textSHA256 === undefined &&
      task.request.imageBytes === undefined &&
      task.request.passwordTicket === undefined
    ) {
      task.redo = {
        ...task.request,
        expectedSources,
        expectedContents: undefined,
        preparedTransforms: undefined,
      };
      task.job.redoable = true;
    }
    this.emit(task);
    await this.checkpoint(task);
    await this.compact(task);
  }
  /**
   * Checks every step of a job's Undo on this Mac before any is taken, so a known conflict never
   * produces a partial Undo.
   */
  private async checkLocalUndo(task: Task): Promise<void> {
    task.undo.forEach((step) => {
      assertLocalPath(step.from);
      assertLocalPath(step.to);
    });
    await this.access(
      task.undo.flatMap((step) =>
        step.trash ? [step.to] : step.remove ? [step.from] : [step.from, step.to],
      ),
    );
    for (const step of task.undo) {
      if (!readTemporalIdentity(step.identity)) throw new Error(olderIdentityMessage);
      if (missingTemporalEvidence(step.identity)) throw new Error(olderCreationMessage);
      await this.withStep(step, async () => {
        const info = await lstat(step.from);
        if (
          !matchesVersionIdentity(info, step.identity) ||
          (!info.isDirectory() && (info.mtimeMs !== step.modified || info.size !== step.size))
        )
          throw new Error(`Cannot undo: ${step.from} changed since the operation.`);
        if (step.proof) {
          const proof = await matchesOutputProof(
            step.from,
            step.proof,
            step.proofVersion,
            step.proofSynthetic,
            step.proofBirthtime,
          );
          if (proof.failure === 'legacy-identity') throw new Error(olderCreationMessage);
          if (!proof.matches)
            throw new Error(
              `Cannot undo: ${step.from} or its contents changed since the operation.`,
            );
        }
        if (!step.remove && (await exists(step.to))) {
          const destination = await lstat(step.to);
          const willVacate = task.undo
            .slice(task.undo.indexOf(step) + 1)
            .some((other) => other.from === step.to);
          if (
            !willVacate &&
            (!step.caseOnly || !matchesVersionIdentity(destination, step.identity))
          )
            throw new Error(`Cannot undo: ${step.to} already exists.`);
        }
      });
    }
  }
  /** Takes a job's Undo steps on this Mac, the last first, each recorded as it is taken. */
  private async undoLocalSteps(task: Task): Promise<void> {
    for (const step of [...task.undo].reverse()) {
      task.intent = { source: step.from, destination: step.remove ? undefined : step.to };
      try {
        await this.checkpoint(task);
        await this.withStep(step, () =>
          fileCoordination.run(
            step.remove
              ? [{ path: step.from, mode: 'delete' }]
              : [
                  { path: step.from, mode: 'move' },
                  { path: step.to, mode: 'write' },
                ],
            async (signal) => {
              signal?.throwIfAborted();
              await this.access(step.remove ? [step.from] : [step.from, step.to]);
              const current = await lstat(step.from);
              if (
                !matchesVersionIdentity(current, step.identity) ||
                (!current.isDirectory() &&
                  (current.size !== step.size || current.mtimeMs !== step.modified))
              )
                throw new Error(`Cannot undo: ${step.from} changed since the operation.`);
              if (
                step.proof &&
                !(
                  await matchesOutputProof(
                    step.from,
                    step.proof,
                    step.proofVersion,
                    step.proofSynthetic,
                    step.proofBirthtime,
                  )
                ).matches
              )
                throw new Error(`Cannot undo: ${step.from} changed since the operation.`);
              if (step.remove) await this.trash(step.from);
              else if (step.caseOnly && (await exists(step.to)))
                await this.changeCase(step.from, step.to);
              // A Trash bookmark authorizes its item without access to browse its parent.
              // Native restoration preserves that boundary and the source's metadata.
              else if (step.trash && process.platform === 'darwin')
                await renameExclusive(
                  fileCoordination.path(step.from),
                  fileCoordination.path(step.to),
                  fileCoordination.purpose(),
                  signal,
                );
              else await publish(step.from, step.to, this.access);
            },
          ),
        );
      } catch (error) {
        if (!(error instanceof ReceiptFailure)) {
          const priorErrors = task.job.errors.length;
          this.reportRenameRecovery(task, error, step.to || step.from);
          if (task.job.errors.length > priorErrors) this.emit(task);
        }
        // Only a process exit leaves an Undo step's outcome unknown; a refused step clears its
        // intent so the next launch keeps the job completed and undoable.
        task.intent = undefined;
        if (!(error instanceof ReceiptFailure)) await this.checkpoint(task).catch(() => {});
        throw error;
      }
      if (!step.remove) this.filesChanged([{ source: step.from, destination: step.to }]);
      if (step.trash) {
        await this.origins.remove([step.from]).catch((error: unknown) => {
          this.notice(`Trash original locations couldn’t be updated: ${errorMessage(error)}`);
        });
      }
      task.undo.splice(task.undo.indexOf(step), 1);
      task.intent = undefined;
      await this.checkpoint(task, false);
    }
  }
  /**
   * Undo on a server. Every step is checked before any item is renamed back: the connection is
   * ready, the item is still what the job left, its earlier name is free and its folder is still
   * there. An item the job made goes to the Trash of the account there. A refused Undo changes
   * nothing and stays offered, as after a lost connection. A copy or move between this Mac and a
   * server has steps on both: all are checked first, then the side its originals came from is put
   * back before the copies on the other go to the Trash, so no item is ever in neither place.
   */
  private async undoRemoteTask(task: Task): Promise<void> {
    const remote = this.remote;
    if (!remote) throw new Error('Server connections are not available in this build.');
    const steps = task.remoteUndo ?? [];
    if (task.undo.length) await this.checkLocalUndo(task);
    await remote.checkAll(steps);
    const macFirst = !!task.undo.length && !hasRemoteLocationScheme(task.request.sources[0] ?? '');
    if (macFirst) await this.undoLocalSteps(task);
    for (const step of [...steps].reverse()) {
      try {
        if ('made' in step) {
          // where the Trash holds the item is known once the Trash has chosen a name for it
          await remote.undo(step, undefined, async (destination) => {
            step.undoing = destination;
            task.intent = { source: step.made, destination };
            await this.checkpoint(task);
          });
        } else {
          task.intent = { source: step.from, destination: step.to };
          await this.checkpoint(task);
          await remote.undo(step);
        }
      } catch (error) {
        // a step whose answer was lost is checked again by the next Undo, which finds it done
        task.intent = undefined;
        if (!(error instanceof ReceiptFailure)) await this.checkpoint(task).catch(() => {});
        throw error;
      }
      steps.splice(steps.indexOf(step), 1);
      task.intent = undefined;
      await this.checkpoint(task, false);
    }
    if (task.undo.length) await this.undoLocalSteps(task);
    task.job.undoable = false;
    delete task.job.historyOrder;
    this.emit(task);
    await this.checkpoint(task);
    await this.compact(task);
  }
  /**
   * An item was put back from a server's Trash by that Trash's own list: the job that moved it
   * there has nothing left to undo.
   */
  remotePutBack(location: string): Promise<void> {
    return this.load().then(() =>
      this.exclusive(
        async () => {
          for (const task of this.tasks.values()) {
            const steps = task.remoteUndo;
            const kept = steps?.filter((step) => !('trash' in step && step.from === location));
            if (!steps || !kept || kept.length === steps.length) continue;
            task.remoteUndo = kept;
            if (!task.undo.length && !kept.length) {
              task.job.undoable = false;
              delete task.job.historyOrder;
            }
            this.emit(task);
            await this.checkpoint(task);
            if (!task.job.undoable) await this.compact(task);
          }
        },
        () => [location],
      ),
    );
  }
  /** Starts an undone operation again as a new job, with every usual check. */
  redo(id: string): string {
    requirePersonForRemoval();
    const task = this.tasks.get(id);
    if (!task?.redo) throw new Error('This operation cannot be redone.');
    const request = task.redo;
    task.redo = undefined;
    task.job.redoable = false;
    this.emit(task);
    return this.startOperation(request, true, task.reviewedFile);
  }
  private withStep<T>(step: UndoStep, work: () => Promise<T>): Promise<T> {
    assertLocalPath(step.from);
    assertLocalPath(step.to);
    return step.trash
      ? this.receiptAccess(
          { path: step.from, directory: !!step.directory, bookmark: step.bookmark },
          work,
        )
      : work();
  }
  /** `replaced` pins a collision's existing item: anything else now at that path is kept. */
  private async trashItem(task: Task, file: string, replaced?: Replaced): Promise<void> {
    const receipt = await fileCoordination.run(
      [{ path: file, mode: 'delete' }],
      async (signal) => {
        signal?.throwIfAborted();
        this.check(task);
        const actual = fileCoordination.path(file);
        await this.access([actual]);
        signal?.throwIfAborted();
        const review = task.reviews?.get(file);
        if (
          task.actor === 'agent' &&
          (replaced ||
            task.request.kind !== 'trash' ||
            !review?.versions.some((item) => item.path === file))
        )
          throw new Error(
            'Review the exact items and folder contents before moving them to Trash.',
          );
        if (replaced && !unchanged(await lstat(actual), replaced))
          throw new Error(
            'The existing item changed after Replace was chosen, so it was kept. Retry to review it again.',
          );
        const applies = (item: { path: string }) =>
          item.path === file || item.path.startsWith(file + path.sep);
        const versions = replaced
          ? task.request.expectedSources?.filter(applies)
          : review?.versions;
        const contents = replaced
          ? task.request.expectedContents?.filter(applies)
          : review?.contents;
        for (const expected of versions ?? []) {
          const current = fileCoordination.path(expected.path);
          await this.access([current]);
          const selected = await entry(current);
          if (!sameSourceVersion(expected.version, sourceVersion(selected)))
            throw new Error('The source changed after review. This item was not moved to Trash.');
          if (
            task.actor === 'agent' &&
            selected.kind === 'directory' &&
            !contents?.some((item) => item.path === expected.path)
          )
            throw new Error('Review the exact folder contents before moving them to Trash.');
        }
        // A folder's version misses nested edits; the contents a person reviewed are compared here,
        // where nothing else can change them before the move. Compared only at approval, a Trash
        // queued behind other work ran on whatever the folder held by then.
        for (const expected of contents ?? []) {
          const current = fileCoordination.path(expected.path);
          await this.access([current]);
          if ((await outputProof(current)) !== expected.proof)
            throw new Error('The contents changed after review. This item was not moved to Trash.');
        }
        signal?.throwIfAborted();
        if (task.reviewedFile) await verifyReviewedFile({ ...task.reviewedFile, path: actual });
        return this.trash(actual, task.reviewedFile).catch((error: unknown) => {
          if (withoutTrash(error))
            throw new NoTrash(
              `${path.basename(file)} was not moved: this volume has no Trash, and Viewer never deletes items.`,
            );
          throw error;
        });
      },
      task.abort.signal,
    );
    if (!receipt) return;
    try {
      await this.receiptAccess(receipt, async () => {
        const info = await lstat(receipt.path);
        const identity = versionIdentity(info);
        await this.origins
          .record([
            {
              file: receipt.path,
              originalPath: file,
              identity,
              modified: info.mtimeMs,
              size: info.size,
            },
          ])
          .catch((error: unknown) => {
            this.notice(`Trash original location couldn’t be saved: ${errorMessage(error)}`);
          });
        const { proof, proofVersion, proofSynthetic, proofBirthtime } = await outputEvidence(
          receipt.path,
        );
        // Too large to prove unchanged, so there is no Undo; said, as a missing bookmark is.
        if (!proof)
          throw new Error(
            'it holds more than 10,000 items, too many to check before putting them back.',
          );
        task.undo.push({
          from: receipt.path,
          to: file,
          trash: true,
          bookmark: receipt.bookmark,
          directory: receipt.directory,
          proof,
          ...(proofVersion === 2 ? { proofVersion } : {}),
          ...(proofSynthetic ? { proofSynthetic } : {}),
          ...(proofBirthtime ? { proofBirthtime } : {}),
          identity,
          modified: info.mtimeMs,
          size: info.size,
        });
      });
    } catch (error) {
      // The item is already in the Trash. Report the missing Undo record rather
      // than presenting a completed move as a failure.
      task.job.errors.push({
        path: file,
        message:
          `Moved to the Trash at ${receipt.path}, but this move can’t be undone: ${errorMessage(error)}`.slice(
            0,
            4000,
          ),
      });
    }
    await this.checkpoint(task);
  }
  /** On volumes without a Trash, preserve the person's replaced item under a free name. */
  private async keepReplaced(task: Task, destination: string, replaced: Replaced): Promise<string> {
    const kept = await previousName(destination, replaced.info.isDirectory());
    await publish(destination, kept, this.access, undefined, async () => {
      if (!unchanged(await lstat(destination), replaced))
        throw new Error(
          'The existing item changed after Replace was chosen, so it was kept. Retry to review it again.',
        );
    });
    const info = await lstat(kept);
    task.undo.push({
      from: kept,
      to: destination,
      identity: versionIdentity(info),
      modified: info.mtimeMs,
      size: info.size,
    });
    task.job.errors.push({
      path: kept,
      message: `This volume has no Trash, so the previous version was kept beside it as ${path.basename(kept)}.`,
    });
    await this.checkpoint(task);
    return kept;
  }
  /** Cancellation and compensation can absorb a failure; its kept paths must still be findable. */
  private reportRenameRecovery(task: Task, error: unknown, file: string): void {
    const recovery = (error as NativeRenameFailure | undefined)?.renameRecovery;
    if (!recovery) return;
    const kept = recovery.entries.filter((entry) => entry.kind === 'kept');
    for (const recoveryPath of kept.length ? kept.map((entry) => entry.path) : [file])
      task.job.errors.push({ path: recoveryPath, message: errorMessage(error).slice(0, 4000) });
  }

  /** Put a replaced item back when its replacement could not be published. */
  private async restoreReplaced(task: Task, destination: string, kept?: string): Promise<boolean> {
    const step = task.undo.findLast(
      (item) => item.to === destination && (kept ? item.from === kept : item.trash),
    );
    if (!step) return false;
    try {
      if (await exists(destination)) return false;
      await this.withStep(step, () =>
        process.platform === 'darwin'
          ? renameExclusive(
              fileCoordination.path(step.from),
              fileCoordination.path(step.to),
              fileCoordination.purpose(),
            )
          : publish(step.from, step.to, this.access),
      );
    } catch (error) {
      this.reportRenameRecovery(task, error, destination);
      return false;
    }
    if (step.trash) {
      await this.origins.remove([step.from]).catch((error: unknown) => {
        this.notice(`Trash original locations couldn’t be updated: ${errorMessage(error)}`);
      });
    }
    task.undo.splice(task.undo.indexOf(step), 1);
    return true;
  }
  /** Replace trashes the existing item only once its replacement is ready to publish. */
  private async publishReplacing(
    task: Task,
    source: string,
    destination: string,
    replaced?: Replaced,
    guard?: () => Promise<void>,
  ): Promise<void> {
    // Without Replace, the exclusive publication below refuses an existing destination.
    await guard?.();
    let kept: string | undefined;
    if (replaced) {
      if (task.actor === 'agent')
        throw new Error('Agents need a separate Trash review before replacing an item.');
      await this.protection.check(destination, 'replaced');
      await this.trashItem(task, destination, replaced).catch(async (error: unknown) => {
        if (!(error instanceof NoTrash)) throw error;
        kept = await this.keepReplaced(task, destination, replaced);
      });
    }
    try {
      await publish(source, destination, this.access, this.transferJob(task), async () => {
        await this.checkAgentOutput(task, destination);
        await guard?.();
      });
    } catch (error) {
      if (replaced && !(await this.restoreReplaced(task, destination, kept)))
        throw new Error(
          kept
            ? `${errorMessage(error)} The replaced item was kept as ${path.basename(kept)}.`
            : `${errorMessage(error)} The replaced item is in the Trash; Undo in File Operations can restore it.`,
        );
      throw error;
    }
  }
  exclusive<T>(
    work: (
      publish: (
        source: string,
        destination: string,
        guard?: () => Promise<void>,
        signal?: AbortSignal,
      ) => Promise<void>,
    ) => Promise<T>,
    /** The paths the work changes. With them it may also run while the current job waits at its
     * prompt, when neither that job nor a queued one involves them; the job goes on once it ends.
     * An Undo waited for the whole queue, so behind any unanswered prompt. */
    footprint?: () => string[],
  ): Promise<T> {
    this.exclusivePending++;
    const task = this.exclusiveQueue
      .catch(() => {})
      .then(async () => {
        // every lane waits: exclusive work starts once no job is in progress anywhere, or beside
        // prompts that every job in progress waits at
        while (this.busy() && !(footprint && this.besidePrompt(footprint())))
          await new Promise<void>((resolve) => this.settled.push(resolve));
        if (this.stopped) throw new Error('The operation service is closed.');
        // no lane starts a job until it ends (`run`)
        this.exclusiveActive = true;
        try {
          return await work((source, destination, guard, signal) =>
            publish(source, destination, this.access, undefined, guard, signal),
          );
        } finally {
          this.exclusiveActive = false;
          this.settle();
          for (const resolve of this.idle.splice(0)) resolve();
          void this.run();
        }
      })
      .finally(() => {
        this.exclusivePending--;
        for (const resolve of this.idle.splice(0)) resolve();
      });
    this.exclusiveQueue = task.then(
      () => {},
      () => {},
    );
    return task;
  }
  private updateHistory(job: OperationJob): void {
    // Clearing the Journal immediately creates a new file in the same place. Keep the
    // old file's Trash receipt without offering an Undo that must refuse the new file.
    if (job.kind === 'trash' && job.sources.length === 1 && job.sources[0] === this.eventHistory)
      job.undoable = false;
    if (job.undoable || job.redoable) job.historyOrder ??= ++this.historyOrder;
  }
  private emit(task: Task): void {
    this.updateHistory(task.job);
    if (isActiveJob(task.job)) delete task.job.dismissed;
    this.dirty.add(task);
    task.job.revision++;
    task.job.errorCount = task.job.errors.length;
    task.lastProgress = performance.now();
    this.changed(structuredClone(task.job));
  }
  private progress(task: Task): void {
    const now = performance.now();
    if (now - task.lastProgress < 80) return;
    task.lastProgress = now;
    const job = task.job;
    job.revision++;
    job.errorCount = job.errors.length;
    this.progressed({
      progress: job.progress,
      detail: job.detail,
      id: job.id,
      revision: job.revision,
      current: job.current,
      bytesDone: job.bytesDone,
      bytesTotal: job.bytesTotal,
      itemsDone: job.itemsDone,
      itemsTotal: job.itemsTotal,
      errorCount: job.errorCount,
    });
  }
  private check(task: Task): void {
    task.abort.signal.throwIfAborted();
  }
  private transferJob(task: Task): TransferJob {
    return {
      check: () => this.check(task),
      signal: task.abort.signal,
      rest: async (signal = task.abort.signal) => {
        if (task.pause.paused) await fileCoordination.letGo()();
        await task.pause.wait(signal);
      },
      started: (file, bytes) => {
        task.job.current = file;
        task.job.bytesTotal += bytes;
      },
      copied: (bytes) => {
        task.job.bytesDone += bytes;
        this.progress(task);
      },
    };
  }
  private async changeCase(source: string, destination: string, task?: Task): Promise<void> {
    const temporary = path.join(path.dirname(source), `.viewer-rename-${randomUUID()}`);
    if (task) {
      // Journal the hidden intermediate name first, so recovery can find it after a crash.
      task.intent = { source, destination, staging: temporary };
      await this.checkpoint(task);
    }
    await publish(source, temporary, this.access, task && this.transferJob(task));
    try {
      await publish(temporary, destination, this.access, task && this.transferJob(task));
    } catch (error) {
      // Restore only when the old name is still available; preserve the intermediate otherwise.
      await publish(temporary, source, this.access).catch((rollback: unknown) => {
        if (!(rollback as NativeRenameFailure | undefined)?.renameRecovery) return;
        if (error instanceof Error) error.message += ' ' + errorMessage(rollback);
        else throw new Error(errorMessage(error) + ' ' + errorMessage(rollback));
      });
      throw error;
    }
  }
  /** The reviewed versions of `source` and what it holds: checked as its item starts, again once a
   * collision is decided and inside the claim that publishes it. Checked only at the start, a source
   * edited while its collision prompt was open was copied or moved. */
  private async checkPins(task: Task, source: string): Promise<void> {
    const destination = task.request.reviewedDestination;
    if (destination) {
      await this.access([destination.path]);
      const info = await entry(destination.path);
      if (
        info.kind !== 'directory' ||
        info.identity !== destination.identity ||
        (await realpath(destination.path)) !== destination.path
      )
        throw new Error(
          'The output folder changed after review. Choose it again before exporting.',
        );
    }
    const versions = source ? task.reviews?.get(source)?.versions : task.request.expectedSources;
    for (const expected of versions ?? []) {
      const current = fileCoordination.path(expected.path);
      await this.access([current]);
      if (!sameSourceVersion(expected.version, sourceVersion(await entry(current))))
        throw new Error('The source changed after review. Prepare a new plan.');
    }
  }
  private async checkAgentOutput(task: Task, destination: string) {
    if (task.actor !== 'agent') return;
    const target = fileCoordination.path(destination);
    const folder = await realpath(path.dirname(target));
    if (inSystemTrash(path.join(folder, path.basename(target))))
      throw new Error(
        'Agents cannot use the Trash as a destination. Request a separate Trash review.',
      );
  }
  /** `directory` says what the source is when it is on a server, which this Mac cannot look at. */
  private async target(
    task: Task,
    source: string,
    destination: string,
    directory?: boolean,
  ): Promise<Target | null> {
    const existing = await lstat(destination).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (task.request.kind === 'archive-add') {
      // what it is for: the archive with the files in it takes the place of the one without
      if (!existing?.isFile()) throw new Error('The archive is no longer there.');
      return { path: destination, replaces: pinReplacement(existing) };
    }
    if (!existing) return { path: destination };
    if (task.request.imageBytes !== undefined) return { path: await numberedName(destination) };
    if (task.request.transform) return { path: await keepBothName(destination) };
    // A disk image takes a free name beside what is there and is never offered Replace.
    if (task.request.kind === 'disk-image') return { path: await keepBothName(destination) };
    // so does an administrator's copy: with that right, nothing in place may be touched
    if (task.request.kind === 'admin-copy')
      return { path: await keepBothName(destination, existing.isDirectory()) };
    // Creating something new never replaces what is already there.
    const agent = task.actor === 'agent';
    let replaceable = !agent && !['mkdir', 'mkfile'].includes(task.request.kind);
    if (source && !hasRemoteLocationScheme(source)) {
      // Another spelling of the source itself must never be offered for Replace. A copy, or a
      // conversion to the source's own format, keeps both.
      if (sameItem(await lstat(source), existing)) {
        if (['copy', 'convert'].includes(task.request.kind))
          return { path: await keepBothName(destination, existing.isDirectory()) };
        throw new Error('Source and destination are the same item.');
      }
      if (await holds(existing, source)) replaceable = false;
    }
    let decision = task.policy;
    if (!decision) {
      task.job.status = 'collision';
      task.job.collision = {
        source,
        destination,
        ...(replaceable ? {} : { replaceable }),
        ...(agent ? { requiresTrashReview: true } : {}),
      };
      const pending = new Promise<CollisionDecision>((resolve) => {
        task.decision = resolve;
      });
      this.emit(task);
      // an Undo waiting for the queue may run meanwhile
      this.settle();
      decision = await pending;
      task.decision = undefined;
      task.job.collision = undefined;
      task.job.status = 'running';
      this.emit(task);
      while (this.exclusiveActive) await new Promise<void>((resolve) => this.settled.push(resolve));
    }
    this.check(task);
    if (decision === 'cancel') {
      task.abort.abort();
      this.check(task);
    }
    if (decision === 'skip') return null;
    if (decision === 'keep-both') {
      const folder =
        directory ??
        (task.request.kind === 'mkdir' ||
          (task.request.kind === 'extract' && extractedName(path.basename(source)).folder) ||
          (task.request.kind !== 'extract' && !!source && (await lstat(source)).isDirectory()));
      return { path: await keepBothName(destination, folder) };
    }
    if (agent) throw new Error('Agents need a separate Trash review before replacing an item.');
    if (!replaceable)
      throw new Error(
        task.request.kind === 'mkdir' || task.request.kind === 'mkfile'
          ? 'A new item cannot replace an existing one. Choose Keep both.'
          : 'The existing item contains the source, so it cannot be replaced. Choose Keep both or Skip.',
      );
    return { path: destination, replaces: pinReplacement(existing) };
  }
  private async transfer(
    task: Task,
    source: string,
    destination: string,
    move: boolean,
    replaced?: Replaced,
  ): Promise<boolean> {
    // The reviewed source is checked again inside the claim that publishes it (see checkPins).
    const guard = () => this.checkPins(task, source);
    if (move && sameDevice(await lstat(source), await stat(path.dirname(destination)))) {
      try {
        await this.publishReplacing(task, source, destination, replaced, guard);
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
        this.reportRenameRecovery(task, error, destination);
      }
    }
    if (move && task.actor === 'agent')
      throw new Error(
        'Moving between volumes removes the original. Copy it and request a separate Trash review.',
      );
    const stage = await privateStage(path.dirname(destination), '.viewer-transfer-', this.trash);
    const staging = stage.file;
    task.intent = { source, destination, staging };
    const fingerprints: CopyFingerprint[] = [];
    const deferred = createDeferredMetadata();
    try {
      if (move || replaced) await this.checkpoint(task);
      else await this.checkpointCopy(task, source);
      // a move removes its sources once this copy is on permanent storage; a copy keeps them
      await copyTree(
        this.transferJob(task),
        source,
        staging,
        fingerprints,
        this.access,
        move ? 'flushed' : 'written',
        deferred,
      );
      this.check(task);
      // Do not clobber a file created while the transfer was in flight.
      if (!replaced && (await exists(destination)))
        throw new Error(
          'A file appeared at the destination during the transfer. Retry to choose a collision action.',
        );
      await this.publishReplacing(task, staging, destination, replaced, guard);
      await deferred.apply(destination);
      if (move) {
        for (const fingerprint of fingerprints) {
          const info = await lstat(fingerprint.file);
          if (
            !matchesVersionIdentity(info, fingerprint.identity) ||
            info.mtimeMs !== fingerprint.info.mtimeMs ||
            info.ctimeMs !== fingerprint.info.ctimeMs ||
            info.size !== fingerprint.info.size ||
            (fingerprint.children &&
              JSON.stringify((await readdir(fingerprint.file)).sort()) !==
                JSON.stringify(fingerprint.children))
          )
            throw new Error(
              'Source changed during the move. The completed copy and the original have both been kept.',
            );
        }
        // The copy's directory entries must be durable on its volume before any
        // original is removed from the other volume.
        await syncDirectories(destination);
        // Remove only the copied entries. A newly created child keeps its directory
        // nonempty, so it survives even if it appears after validation.
        for (const fingerprint of [...fingerprints].reverse()) {
          await fileCoordination.run(
            [{ path: fingerprint.file, mode: 'delete' }],
            async (signal) => {
              signal?.throwIfAborted();
              this.check(task);
              const file = fileCoordination.path(fingerprint.file);
              await this.access([file]);
              const current = await lstat(file);
              if (
                !matchesVersionIdentity(current, fingerprint.identity) ||
                (!current.isDirectory() &&
                  (current.ctimeMs !== fingerprint.info.ctimeMs ||
                    current.size !== fingerprint.info.size))
              )
                throw new Error(
                  'Source changed during the move. The completed copy and remaining original items have been kept.',
                );
              if (current.isDirectory()) await removeEmptyDirectory(file);
              else await unlinkVerified(file);
            },
            task.abort.signal,
          );
        }
      }
      return false;
    } finally {
      await deferred.close();
      await this.disposeStage(task, stage);
    }
  }
  /** Cleanup never replaces an item's real outcome; what it keeps is reported: partial content, or
   * the `unused` optimized copy the item did not publish because it was no smaller. */
  private async disposeStage(
    task: Task,
    stage: { file: string; dispose(): Promise<string | undefined> },
    unused?: string,
  ): Promise<void> {
    let kept: string | undefined;
    try {
      kept = await stage.dispose();
    } catch (error) {
      task.job.errors.push({ path: path.dirname(stage.file), message: errorMessage(error) });
      return;
    }
    if (!kept) return;
    if (task.actor === 'agent') {
      task.job.errors.push({
        path: kept,
        message: 'Temporary content was kept here. Moving it to Trash needs a separate review.',
      });
      return;
    }
    // The stage keeps its contents' names wherever cleanup moved it.
    const copy = unused && path.join(kept, path.basename(unused));
    task.job.errors.push(
      copy
        ? {
            path: copy,
            message: `The unused optimized copy could not be moved to the Trash, so it was kept at ${copy}.`,
          }
        : {
            path: kept,
            message:
              'Partial temporary content could not be moved to the Trash, so it was kept here for inspection.',
          },
    );
  }
  /**
   * Starts queued jobs, each in its lanes (`lanesOf`) as soon as none of them has a job in progress
   * and no job queued before it shares one: the jobs of this Mac keep one order, and so do the jobs
   * of each server, while a job on a server runs beside them. Ends once no job can start; a job
   * that ends, and exclusive work that ends, start it again.
   */
  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.load();
      for (;;) {
        // nor does a job start while exclusive work runs, beside prompts or not
        while (this.exclusiveActive)
          await new Promise<void>((resolve) => this.settled.push(resolve));
        // only a copy or a move with a server, or a paused one, lets a job's place matter
        this.rested = false;
        if (
          [...this.actives, ...this.queue].some(
            (task) => crossesToServer(task) || task.pause.paused,
          )
        )
          await this.learnFootprints();
        // exclusive work may have begun while they were learned
        while (this.exclusiveActive)
          await new Promise<void>((resolve) => this.settled.push(resolve));
        const task = this.startable();
        if (!task) {
          if (this.rested) continue;
          break;
        }
        this.queue.splice(this.queue.indexOf(task), 1);
        this.actives.add(task);
        this.settle();
        void this.runLane(task);
      }
    } catch (error) {
      this.stopAfterReceiptFailure(error);
    } finally {
      this.running = false;
      this.settle();
      for (const resolve of this.idle.splice(0)) resolve();
    }
  }
  /** One job in its lane; once it ends, the jobs that may start next. */
  private async runLane(task: Task): Promise<void> {
    try {
      await runQueuedOperation(task.actor ?? 'person', () => this.runTask(task));
    } catch (error) {
      this.stopAfterReceiptFailure(error, task);
    } finally {
      task.image = undefined;
      task.reviews = undefined;
      this.actives.delete(task);
      this.settle();
      for (const resolve of this.idle.splice(0)) resolve();
      void this.run();
    }
  }
  /** One job: each item in turn, then its outcome. A failed item is reported and the next one
   * starts; a cancelled job stops at its current item. */
  private async runTask(task: Task): Promise<void> {
    const { job, request } = task;
    if (task.remoteUndo) return this.runRemoteTask(task);
    assertLocalOperation(request);
    job.status = 'running';
    this.emit(task);
    let failure: Failure | undefined;
    for (const source of singleOutput(request) ? [''] : request.sources) {
      const priorErrors = job.errors.length;
      try {
        await task.pause.wait(task.abort.signal);
        // A skipped item waits for the job's last record; a kept one is recorded already.
        if ((await this.runItem(task, source)) !== 'done') continue;
      } catch (error) {
        if (error instanceof ReceiptFailure) throw error;
        if (task.abort.signal.aborted) {
          this.reportRenameRecovery(task, error, source || request.destination!);
          break;
        }
        // Cleanup may already have reported retained partial content. Keep this item's
        // original failure before those details, without reordering earlier items.
        const closed = await this.folderClosed(request, error);
        job.errors.splice(priorErrors, 0, {
          path: source || request.destination!,
          message: closed
            ? 'You don’t have permission to add items to this folder.'
            : errorMessage(error).slice(0, 4000),
        });
        if (source && closed && this.administratorMayCopy(task)) (job.refused ??= []).push(source);
        job.itemsDone++;
        failure = { intent: task.intent ?? failure?.intent };
      }
      this.progress(task);
      await this.checkpoint(task, false);
    }
    await this.settleJob(task, failure);
  }
  /** Whether a copy or a move failed only because its folder is not the person's to change. A folder
   * macOS keeps private (EPERM) is not one: a password does not open it. */
  private async folderClosed(request: OperationRequest, error: unknown): Promise<boolean> {
    const { kind, destination } = request;
    if (
      (kind !== 'copy' && kind !== 'move') ||
      !destination ||
      (error as NodeJS.ErrnoException).code !== 'EACCES'
    )
      return false;
    return access(destination, constants.W_OK).then(
      () => false,
      (reason: NodeJS.ErrnoException) => reason.code === 'EACCES',
    );
  }
  /** A person's plain copy, where Copy as Administrator… can be offered. */
  private administratorMayCopy({ request, actor }: Task): boolean {
    return (
      request.kind === 'copy' &&
      !request.name &&
      actor !== 'agent' &&
      this.administrator.available()
    );
  }
  /**
   * What the person chose for a name another item has on a server, asked as a job of this Mac asks
   * it: at the job's prompt in File Operations, where Skip, Keep Both and Replace are offered and
   * Cancel ends the job. Exclusive work over other paths, an Undo among it, may run meanwhile.
   */
  private async remoteCollision(
    task: Task,
    destination: string,
    replaceable: boolean,
    /** The item that would take the name, when it is not the job's first; a new folder has none. */
    source = task.request.sources[0] ?? destination,
  ): Promise<RemoteDecision> {
    // only the person is ever asked, and only the person can answer (`resolve`)
    if (task.actor === 'agent' || agentOperation())
      throw new Error('Agents need a separate Trash review before replacing an item.');
    let decision = task.policy;
    if (!decision) {
      task.job.status = 'collision';
      task.job.collision = {
        source,
        destination,
        ...(replaceable ? {} : { replaceable }),
      };
      const pending = new Promise<CollisionDecision>((resolve) => {
        task.decision = resolve;
      });
      this.emit(task);
      this.settle();
      decision = await pending;
      task.decision = undefined;
      task.job.collision = undefined;
      task.job.status = 'running';
      this.emit(task);
      while (this.exclusiveActive) await new Promise<void>((resolve) => this.settled.push(resolve));
    }
    this.check(task);
    if (decision === 'cancel') {
      task.abort.abort();
      this.check(task);
    }
    if (decision === 'replace' && !replaceable)
      throw new Error('The existing item has to stay where it is. Choose Keep Both or Skip.');
    return decision as RemoteDecision;
  }
  /** A step taken before the job ends, as a Replace's first, is in its record at once. */
  private remoteSteps(task: Task): RemoteSteps {
    return {
      add: async (step) => {
        task.remoteUndo?.push(step);
        await this.checkpoint(task);
      },
      drop: async (step) => {
        const index = task.remoteUndo?.indexOf(step) ?? -1;
        if (index >= 0) task.remoteUndo!.splice(index, 1);
        await this.checkpoint(task);
      },
    };
  }
  /** One item's change on a server, by the job's kind; none when the person skipped the item. */
  private remoteChange(
    task: Task,
    remote: RemoteExecutor,
    source: string,
  ): Promise<RemoteChange | undefined> {
    const { job, request } = task;
    const { signal } = task.abort;
    const intent = async (destination: string, staging?: string, from?: string) => {
      task.intent = { source: from ?? source, destination, ...(staging ? { staging } : {}) };
      await this.checkpoint(task);
    };
    const steps = this.remoteSteps(task);
    // the copies made before this one: the job's bytes and progress count them too
    const { bytesDone, itemsDone, itemsTotal } = job;
    switch (request.kind) {
      case 'trash':
        return remote.trash(source, signal, intent);
      case 'mkdir':
        return remote.createFolder(
          source,
          request.name ?? '',
          signal,
          intent,
          (destination, replaceable) => this.remoteCollision(task, destination, replaceable),
        );
      case 'duplicate':
        return remote.duplicate(
          source,
          signal,
          intent,
          (bytes, total, fraction) => {
            const made = Math.min(1, fraction ?? (total > 0 ? bytes / total : 1));
            job.bytesDone = bytesDone + bytes;
            job.bytesTotal = bytesDone + total;
            job.progress = Math.min(1, (itemsDone + made) / itemsTotal);
            this.progress(task);
          },
          task.pause,
        );
      default:
        return remote.rename(
          source,
          request.name ?? '',
          signal,
          intent,
          (destination, replaceable) => this.remoteCollision(task, destination, replaceable),
          steps,
        );
    }
  }
  /**
   * One job on a server: its items in turn, then its outcome, recorded as a local job's is. Where an
   * item is going is on disk before the server is asked, so an interrupted job says what to look for.
   * A job refused before that has changed nothing, and names no places to look at. Nor does a copy
   * that did not finish once the part of it the server held is in the Trash there; a part that
   * stays in its folder is named, also when the person cancelled the copy.
   */
  private async runRemoteTask(task: Task): Promise<void> {
    const { job, request } = task;
    if (request.kind === 'copy' || request.kind === 'move') return this.runTransferTask(task);
    job.status = 'running';
    this.emit(task);
    let failure: Failure | undefined;
    // a new folder has no source: the folder it is made in stands for it
    for (const source of request.sources.length ? request.sources : [request.destination!]) {
      try {
        await task.pause.wait(task.abort.signal);
        if (!this.remote) throw new Error('Server connections are not available in this build.');
        job.current = source;
        this.progress(task);
        const change = await this.remoteChange(task, this.remote, source);
        if (change) {
          task.remoteUndo?.push(change.step);
          // a new folder is its own source, as nothing became it
          const from = request.sources.length ? source : change.source;
          job.completed.push({ source: from, destination: change.destination });
          // a Replace whose Trash could not take the item that had the name says where it stays
          if (change.kept) job.errors.push(change.kept);
        }
        job.itemsDone++;
        task.intent = undefined;
      } catch (error) {
        if (error instanceof ReceiptFailure) throw error;
        const unfinished = error instanceof RemoteCopyFailure ? error : undefined;
        if (unfinished && !unfinished.kept) task.intent = undefined;
        if (task.abort.signal.aborted) {
          if (unfinished?.kept)
            job.errors.push({ path: source, message: unfinished.note!.slice(0, 4000) });
          else if (unfinished?.note) job.detail = unfinished.note;
          break;
        }
        job.errors.push({ path: source, message: errorMessage(error).slice(0, 4000) });
        job.itemsDone++;
        failure = { intent: task.intent ?? failure?.intent };
      }
      this.progress(task);
      if (request.sources.length > 1) await this.checkpoint(task, false);
    }
    await this.settleJob(task, failure);
  }
  /**
   * A copy or a move between this Mac and a server, or between servers (ADR 0023): each item in
   * turn, as a job of this Mac runs them. Every copy is made under a hidden or private name, checked,
   * and only then given its own; a move then puts its original in the Trash of its own side, and
   * never deletes it. An item refused before anything was made names no places to look at; the part
   * of a copy that did not finish is in a Trash, or named where it stays.
   */
  private async runTransferTask(task: Task): Promise<void> {
    const { job, request } = task;
    job.status = 'running';
    this.emit(task);
    let failure: Failure | undefined;
    for (const source of request.sources) {
      const priorErrors = job.errors.length;
      try {
        await task.pause.wait(task.abort.signal);
        const transfers = this.transfers;
        if (!transfers) throw new Error('Server connections are not available in this build.');
        job.current = source;
        this.progress(task);
        const destination = await this.transferItem(task, transfers, source);
        if (destination) job.completed.push({ source, destination });
        job.itemsDone++;
        task.intent = undefined;
      } catch (error) {
        if (error instanceof ReceiptFailure) throw error;
        const unfinished = error instanceof RemoteCopyFailure ? error : undefined;
        // the part of the copy the server held is in the Trash there: nothing is left to look for
        if (unfinished && !unfinished.kept) task.intent = undefined;
        if (task.abort.signal.aborted) {
          if (unfinished?.kept && unfinished.note)
            job.errors.push({ path: source, message: unfinished.note.slice(0, 4000) });
          else if (unfinished?.note) job.detail = unfinished.note;
          else this.reportRenameRecovery(task, error, source);
          break;
        }
        // cleanup may have named a part it kept: this item's own failure comes first
        job.errors.splice(priorErrors, 0, {
          path: source,
          message: errorMessage(error).slice(0, 4000),
        });
        job.itemsDone++;
        failure = { intent: task.intent ?? failure?.intent };
      }
      this.progress(task);
      await this.checkpoint(task, false);
    }
    await this.settleJob(task, failure);
  }
  /** One item of a transfer: where its copy went, or nothing when the person skipped it. */
  private transferItem(
    task: Task,
    transfers: RemoteTransfers,
    source: string,
  ): Promise<string | undefined> {
    const { job, request } = task;
    const destination = request.destination!;
    const move = request.kind === 'move';
    const before = job.bytesDone;
    let size = 0;
    const hooks: TransferHooks = {
      signal: task.abort.signal,
      pause: task.pause,
      intent: async (place, staging, from) => {
        task.intent = {
          source: from ?? source,
          destination: place,
          ...(staging ? { staging } : {}),
        };
        await this.checkpoint(task);
      },
      collide: (place, replaceable) => this.remoteCollision(task, place, replaceable, source),
      steps: this.remoteSteps(task),
      sized: (bytes) => {
        size += bytes;
        job.bytesTotal += bytes;
        this.progress(task);
      },
      copied: (bytes) => {
        job.bytesDone = before + bytes;
        this.progress(task);
      },
    };
    /**
     * An item that is copied counts all its bytes. The worker reports a transfer's bytes a few
     * times a second at most, so the last report of a file is seldom its last byte (2026-12-21: a
     * finished 20 MB upload to a real `sshd` said 13.5 MB).
     */
    const whole = (placed: string | undefined) => {
      if (placed) {
        job.bytesDone = before + size;
        this.progress(task);
      }
      return placed;
    };
    if (!hasRemoteLocationScheme(source))
      return this.uploadItem(task, transfers, source, destination, move, hooks).then(whole);
    if (!hasRemoteLocationScheme(destination))
      return this.downloadItem(task, transfers, source, destination, move, hooks).then(whole);
    return this.serverItem(task, transfers, source, destination, move, hooks).then(whole);
  }
  /**
   * A move whose original could not go to its Trash ends as a copy: both items stay, and the job
   * says so. The copy keeps its Undo.
   */
  private movedAsCopy(error: unknown): Error {
    return new Error(
      `${errorMessage(error).replace(/\.?$/, '.')} The copy is in place, and the original stays where it was.`,
    );
  }
  /** An item of this Mac to a folder of a server; for a move, then the original to the Trash. */
  private async uploadItem(
    task: Task,
    transfers: RemoteTransfers,
    source: string,
    folder: string,
    move: boolean,
    hooks: TransferHooks,
  ): Promise<string | undefined> {
    assertLocalPath(source);
    await this.access([source]);
    if (move) await this.protection.check(source, 'moved or renamed');
    const mac = await transfers.readMac(source, move);
    hooks.sized(mac.walk.bytes);
    const change = await transfers.upload(mac, folder, move, hooks);
    if (!change) return undefined;
    task.remoteUndo!.push(change.step);
    if (change.kept) task.job.errors.push(change.kept);
    // said once the copy is there: what of the original the server does not keep
    if (mac.lost)
      task.job.errors.push({
        path: change.destination,
        message: lostOnServer(mac.name, mac.lost, mac.directory),
      });
    await this.checkpoint(task);
    if (move) {
      try {
        await transfers.checkMac(mac);
        task.intent = { source };
        await this.checkpoint(task);
        await this.trashItem(task, source);
      } catch (error) {
        if (error instanceof ReceiptFailure || task.abort.signal.aborted) throw error;
        throw this.movedAsCopy(error);
      }
    }
    return change.destination;
  }
  /**
   * An item of a server to a folder of this Mac: refused first when this Mac's disk could not hold
   * it as it is, then asked about at the job's prompt when the name is taken, as a copy on this Mac
   * is. It is made in a private folder beside its destination and published there; a move then puts
   * the original in the Trash of the account on the server.
   */
  private async downloadItem(
    task: Task,
    transfers: RemoteTransfers,
    source: string,
    folder: string,
    move: boolean,
    hooks: TransferHooks,
  ): Promise<string | undefined> {
    assertLocalPath(folder);
    await this.access([folder]);
    const server = await transfers.readServer(source, move, task.abort.signal, task.pause);
    const named = path.join(folder, server.name);
    await transfers.checkMacNames(server, named, move);
    hooks.sized(Number(server.bytes));
    const resolved = await this.target(task, source, named, server.kind === 'directory');
    if (!resolved) return undefined;
    const destination = resolved.path;
    this.check(task);
    await this.access([destination]);
    const stage = await privateStage(folder, '.viewer-transfer-', this.trash);
    const staging = stage.file;
    task.intent = { source, destination, staging };
    try {
      await this.checkpoint(task);
      // a move removes nothing, but its copy is on permanent storage before the original goes
      await transfers.download(server, staging, move, hooks);
      this.check(task);
      await this.publishReplacing(task, staging, destination, resolved.replaces);
    } finally {
      await this.disposeStage(task, stage);
    }
    await transfers.finishFolder(server, destination).catch((error: unknown) => {
      task.job.errors.push({
        path: destination,
        message: `Its folder keeps the permissions only you have: ${errorMessage(error)}`.slice(
          0,
          4000,
        ),
      });
    });
    await this.recordMade(task, destination);
    await this.checkpoint(task);
    if (move) {
      try {
        task.remoteUndo!.push((await transfers.trashOriginal(server, hooks)).step);
      } catch (error) {
        if (error instanceof ReceiptFailure || task.abort.signal.aborted) throw error;
        throw this.movedAsCopy(error);
      }
    }
    return destination;
  }
  /**
   * An item of a server to a folder of another server, or of the same one. A move on one disk of a
   * server is a rename; otherwise the item is copied, through this Mac's memory between servers,
   * and a move then puts the original in the Trash of the account on its server.
   */
  private async serverItem(
    task: Task,
    transfers: RemoteTransfers,
    source: string,
    folder: string,
    move: boolean,
    hooks: TransferHooks,
  ): Promise<string | undefined> {
    const same = transferSide(source) === transferSide(folder);
    if (same && move) {
      const moved = await transfers.moveWithin(source, folder, hooks);
      if (moved !== 'copy') {
        if (!moved) return undefined;
        task.remoteUndo!.push(moved.step);
        if (moved.kept) task.job.errors.push(moved.kept);
        return moved.destination;
      }
    }
    const server = await transfers.readServer(source, move, task.abort.signal, task.pause);
    hooks.sized(Number(server.bytes));
    const change = same
      ? await transfers.copyWithin(server, folder, move, hooks)
      : await transfers.relay(server, folder, move, hooks);
    if (!change) return undefined;
    task.remoteUndo!.push(change.step);
    if (change.kept) task.job.errors.push(change.kept);
    await this.checkpoint(task);
    if (move) {
      try {
        task.remoteUndo!.push((await transfers.trashOriginal(server, hooks)).step);
      } catch (error) {
        if (error instanceof ReceiptFailure || task.abort.signal.aborted) throw error;
        throw this.movedAsCopy(error);
      }
    }
    return change.destination;
  }
  /** One source, or the one output of a single-output job. */
  private async runItem(task: Task, source: string): Promise<ItemOutcome> {
    const { job, request } = task;
    // A combined output reads every input. An individual item only touches its source and targets.
    if (source) {
      assertLocalPath(source);
      assertLocalDestinations(request);
    } else assertLocalOperation(request);
    await this.admit(task, source);
    // A transfer moves only within one volume. Its destination folder is resolved, as
    // the transfer itself resolves it, so a link to a folder on another volume copies.
    const move =
      request.kind === 'move' ||
      request.kind === 'rename' ||
      (request.kind === 'transfer' &&
        sameDevice(await lstat(source), await stat(request.destination!)));
    let destination: string | undefined;
    let statistics: Statistics | undefined;
    let correction: CorrectionReport | undefined;
    if (request.kind === 'trash') {
      await this.protection.check(source, 'moved to the Trash');
      await this.trashItem(task, source);
    } else {
      if (move) await this.protection.check(source, 'moved or renamed');
      const placed = await this.place(task, source, move);
      if (placed === 'skipped' || placed === 'kept') return placed;
      ({ destination, statistics, correction } = placed);
    }
    job.completed.push({
      source,
      destination,
      ...statistics,
      ...(correction ? { correction } : {}),
    });
    if (destination && move) this.filesChanged([{ source, destination }]);
    job.itemsDone++;
    task.intent = undefined;
    return 'done';
  }
  /** What an item checks before it changes anything: that it is still wanted, accessible and as
   * reviewed. Its intent names the folder chosen until its output is named. */
  private async admit(task: Task, source: string): Promise<void> {
    const { job, request } = task;
    this.check(task);
    await this.access([source, request.destination].filter((file): file is string => !!file));
    await this.checkPins(task, source);
    job.current = source || request.destination;
    task.intent = { source, destination: request.destination };
    // Each intent is made durable immediately before the first change it covers;
    // Trash is the only change that follows directly.
    if (request.kind === 'trash') await this.checkpoint(task);
    this.progress(task);
  }
  /** An item's output: named and guarded, made once any collision is resolved, and given its
   * Undo. Resolves with where it went, or how the item ended without one. */
  private async place(
    task: Task,
    source: string,
    move: boolean,
  ): Promise<
    | { destination: string; statistics?: Statistics; correction?: CorrectionReport }
    | 'skipped'
    | 'kept'
  > {
    const { job, request } = task;
    if (move && task.actor === 'agent' && process.platform !== 'darwin')
      throw new Error('Copy the item and request a separate Trash review for the original.');
    const named = await this.nameOutput(task, source);
    // Case-only renames on case-insensitive macOS volumes need an intermediate name.
    if (request.kind === 'rename' && (await sameItemAt(source, named))) {
      await this.changeCase(source, named, task);
      await this.recordUndo(task, source, named, move, { movedInPlace: true, caseOnly: true });
      return { destination: named };
    }
    const resolved = await this.target(task, source, named);
    if (!resolved) {
      // Skipped, the item changed nothing, so it leaves nothing to recover.
      task.intent = undefined;
      job.itemsDone++;
      this.progress(task);
      return 'skipped';
    }
    const destination = resolved.path;
    this.check(task);
    // A collision prompt can stay open indefinitely.
    await this.checkPins(task, source);
    await this.access([destination]);
    task.intent = { source, destination };
    // A copy's first change is its private staging folder, and transfer() syncs the
    // intent naming that folder before anything is copied; this one need not wait.
    const copying = !move && ['copy', 'duplicate', 'transfer'].includes(request.kind);
    await this.checkpoint(task, !copying);
    const made = await this.produce(task, source, destination, move, resolved.replaces);
    if (made === 'kept') return made;
    await this.recordUndo(task, source, destination, move, made);
    return { destination, statistics: made.statistics, correction: made.correction };
  }
  /** An item's output path, refused when it is the source or lies inside it. The path becomes the
   * item's intent once its access is checked, so a later refusal leaves it as recovery. */
  private async nameOutput(task: Task, source: string): Promise<string> {
    const { request } = task;
    const destination =
      request.kind === 'duplicate'
        ? await keepBothName(
            source,
            await lstat(source).then(
              (info) => info.isDirectory(),
              () => false,
            ),
          )
        : request.kind === 'alias'
          ? await aliasName(source)
          : outputName(request, source);
    await this.access([destination]);
    task.intent = { source, destination };
    await this.checkAgentOutput(task, destination);
    await guardDestination(request, source, destination);
    return destination;
  }
  /** Makes an item's output at `destination`, by kind. */
  private async produce(
    task: Task,
    source: string,
    destination: string,
    move: boolean,
    replaced?: Replaced,
  ): Promise<Produced> {
    switch (task.request.kind) {
      case 'mkdir':
        await this.createNew(task, destination, (folder) => mkdir(folder));
        return {};
      case 'mkfile':
        if (task.request.imageBytes !== undefined) return this.writeImage(task, destination);
        await this.createNew(task, destination, async (file) =>
          (await open(file, 'wx', 0o644)).close(),
        );
        return {};
      case 'alias':
        return this.createAlias(task, source, destination, replaced);
      case 'compress':
      case 'archive-add':
      case 'extract':
        return this.buildArchive(task, source, destination, replaced);
      case 'disk-image':
        return this.buildDiskImage(task, source, destination);
      case 'admin-copy':
        // read first with the person's own rights: the password is for the folder, not the file
        await access(source, constants.R_OK);
        await this.administrator.copy(source, destination);
        task.job.detail = 'Undo is not offered: only an administrator can change this folder.';
        return {};
      case 'convert':
        return this.convertItem(task, source, destination, replaced);
      default:
        return { movedInPlace: await this.transfer(task, source, destination, move, replaced) };
    }
  }
  /** A picture's final name is published only after its complete staged contents are synced. */
  private writeImage(task: Task, destination: string): Promise<Produced> {
    return this.withStage(task, '', destination, { prefix: '.viewer-image-' }, async (staging) => {
      await this.createNew(task, staging, async (file) => {
        this.check(task);
        const image = task.image!;
        const output = await open(file, 'wx', 0o644);
        try {
          await output.writeFile(image, { signal: task.abort.signal });
          this.check(task);
          await output.sync();
          this.check(task);
          task.job.bytesDone = image.length;
          task.job.bytesTotal = image.length;
        } finally {
          task.image = undefined;
          await output.close();
        }
      });
      return {};
    });
  }
  /** A new folder or file, created inside its claim. Exclusive creation: an item that appeared
   * meanwhile is never touched. */
  private async createNew(
    task: Task,
    destination: string,
    create: (file: string) => Promise<unknown>,
  ): Promise<void> {
    await fileCoordination.run(
      [{ path: destination, mode: 'write' }],
      async (signal) => {
        signal?.throwIfAborted();
        this.check(task);
        const actual = fileCoordination.path(destination);
        await this.access([actual]);
        await create(actual);
      },
      task.abort.signal,
    );
  }
  /** A Finder alias to `source`. */
  private createAlias(
    task: Task,
    source: string,
    destination: string,
    replaced?: Replaced,
  ): Promise<Produced> {
    const staged = { prefix: '.viewer-alias-', replaced };
    return this.withStage(task, source, destination, staged, async (staging) => {
      await fileCoordination.run(
        [
          { path: source, mode: 'metadata' },
          { path: staging, mode: 'write' },
        ],
        async (signal) => {
          signal?.throwIfAborted();
          await this.access([fileCoordination.path(source), fileCoordination.path(staging)]);
          signal?.throwIfAborted();
          await macFiles().alias(fileCoordination.path(source), fileCoordination.path(staging));
        },
        task.abort.signal,
      );
      return {};
    });
  }
  /** An archive of the selection, or the contents of the archive `source`. */
  private buildArchive(
    task: Task,
    source: string,
    destination: string,
    replaced?: Replaced,
  ): Promise<Produced> {
    const { job, request } = task;
    // 7-Zip gives a name without an ending one of its own
    const extension =
      request.kind === 'compress'
        ? archiveExtension(request.archiveFormat ?? 'zip')
        : request.kind === 'archive-add'
          ? path.extname(destination).toLowerCase()
          : undefined;
    const staged = { prefix: '.viewer-archive-', extension, replaced };
    return this.withStage(task, source, destination, staged, async (staging) => {
      const work = {
        signal: task.abort.signal,
        access: this.access,
        mark:
          process.platform === 'darwin'
            ? (archive: string, file: string) => !!macFiles().copyQuarantine?.(archive, file)
            : undefined,
        progress: (file: string, done: number, total: number) => {
          job.current = file;
          job.detail = undefined;
          job.bytesDone = done;
          job.bytesTotal = total;
          this.progress(task);
        },
      };
      // a large archive takes a while before its first file
      job.current = source || request.sources[0];
      job.detail = request.kind === 'extract' ? 'Reading the archive' : 'Reading the files';
      this.progress(task);
      const password =
        request.passwordTicket === undefined
          ? undefined
          : this.archivePasswords.take(request.passwordTicket);
      if (request.kind === 'compress')
        await createArchive(request.sources, staging, work, {
          format: request.archiveFormat ?? 'zip',
          password,
        });
      else if (request.kind === 'archive-add')
        await addToArchive(request.sources, destination, staging, work);
      else await extractArchive(source, staging, work, password);
      job.detail = undefined;
      return {};
    });
  }
  /** A disk image of the folder `source`, written in a private stage and published under its
   * name when complete: a cancelled or failed job leaves no partial image. */
  private buildDiskImage(task: Task, source: string, destination: string): Promise<Produced> {
    const { job, request } = task;
    const staged = { prefix: '.viewer-disk-image-', extension: diskImageExtension };
    return this.withStage(task, source, destination, staged, async (staging) => {
      if (!(await lstat(source)).isDirectory())
        throw new Error('A disk image is made from a folder.');
      job.current = source;
      job.detail = 'Reading the folder';
      this.progress(task);
      await this.diskImages.create(
        source,
        staging,
        {
          format: request.imageFormat!,
          volumeName: diskImageVolumeName(path.basename(destination)),
        },
        {
          signal: task.abort.signal,
          access: this.access,
          progress: (fraction) => {
            job.progress = Math.max(job.progress || 0, Math.min(1, fraction));
            job.detail = 'Writing the image';
            this.progress(task);
          },
        },
      );
      await this.checkPins(task, source);
      job.detail = undefined;
      return {};
    });
  }
  /** A converted or transformed copy. An optimized candidate no smaller than its original is
   * not published: the original is kept. */
  private convertItem(
    task: Task,
    source: string,
    destination: string,
    replaced?: Replaced,
  ): Promise<Produced> {
    const { job, request } = task;
    const { transform } = request;
    const staged = {
      prefix: '.viewer-convert-',
      extension: path.extname(destination),
      replaced,
      guard: transform
        ? async () => {
            await this.checkPins(task, source);
            await this.transforms?.validateReview?.(transform, source ? [source] : request.sources);
          }
        : undefined,
    };
    const progress = (fraction: number, detail: string) => {
      job.progress = Math.max(
        job.progress || 0,
        (job.itemsDone + Math.max(0, Math.min(1, fraction))) / Math.max(1, job.itemsTotal),
      );
      job.detail = detail;
      this.progress(task);
    };
    return this.withStage(task, source, destination, staged, async (staging) => {
      const inputs = source ? [source] : request.sources;
      await this.access([...inputs, staging]);
      job.current = source || destination;
      if (!transform) {
        await this.images.convert(request.conversion!, inputs, staging, task.abort.signal);
        return {};
      }
      const result = await this.transforms!.execute(
        transform,
        inputs,
        staging,
        task.abort.signal,
        progress,
        request.preparedTransforms?.find((candidate) => candidate.path === source)?.id,
      );
      if (!result) return {};
      if ('correction' in result) return { correction: result.correction };
      await this.checkPins(task, source);
      const statistics = { ...result, optimized: result.outputBytes < result.inputBytes };
      return statistics.optimized ? { statistics } : this.keepOriginal(task, source, statistics);
    });
  }
  /** Records an item whose original is kept: done, its intent cleared, and synced before its
   * stage is cleaned. */
  private async keepOriginal(task: Task, source: string, statistics: Statistics): Promise<'kept'> {
    const { job } = task;
    job.completed.push({ source, ...statistics });
    job.itemsDone++;
    task.intent = undefined;
    job.detail = 'Already compact · original kept';
    await this.checkpoint(task);
    this.progress(task);
    return 'kept';
  }
  /**
   * Makes an output in a private stage beside `destination` and publishes it there; a collision's
   * existing item goes to the Trash only then. The intent naming the stage is synced before
   * anything is written into it, and the stage is cleaned however the item ends.
   */
  private async withStage(
    task: Task,
    source: string,
    destination: string,
    staged: Staged,
    make: (staging: string) => Promise<Produced>,
  ): Promise<Produced> {
    const stage = await privateStage(path.dirname(destination), staged.prefix, this.trash);
    const staging = stage.file + (staged.extension ?? '');
    task.intent = { source, destination, staging };
    let made: Produced | undefined;
    try {
      await this.checkpoint(task);
      made = await make(staging);
      if (made === 'kept') return made;
      this.check(task);
      await this.publishReplacing(task, staging, destination, staged.replaced, staged.guard);
      if (task.request.imageBytes !== undefined) task.imagePublished = true;
      return made;
    } finally {
      await this.disposeStage(task, stage, made === 'kept' ? staging : undefined);
    }
  }
  /** An item's Undo: moving it back when it moved within its volume, or removing what it created
   * once that is proven unchanged. A move across volumes has neither. */
  private async recordUndo(
    task: Task,
    source: string,
    destination: string,
    move: boolean,
    made: Made,
  ): Promise<void> {
    if (made.movedInPlace) {
      const info = await lstat(destination);
      task.undo.push({
        from: destination,
        to: source,
        identity: versionIdentity(info),
        modified: info.mtimeMs,
        size: info.size,
        caseOnly: !!made.caseOnly,
      });
    }
    if (!move && creatingKinds.includes(task.request.kind))
      await this.recordMade(task, destination);
  }
  /** The Undo of an item a job made: to the Trash, once it is proven unchanged. */
  private async recordMade(task: Task, destination: string): Promise<void> {
    const { proof, proofVersion, proofSynthetic, proofBirthtime } =
      await outputEvidence(destination);
    if (!proof) (task.unproven ??= []).push(destination);
    if (proof) {
      const info = await lstat(destination);
      task.undo.push({
        from: destination,
        to: '',
        remove: true,
        proof,
        ...(proofVersion === 2 ? { proofVersion } : {}),
        ...(proofSynthetic ? { proofSynthetic } : {}),
        ...(proofBirthtime ? { proofBirthtime } : {}),
        identity: versionIdentity(info),
        modified: info.mtimeMs,
        size: info.size,
      });
    }
  }
  /**
   * A job's outcome once its items have run, recorded and compacted. A job in which any item failed
   * has failed, whatever else completed; a note beside a completed item, such as content its cleanup
   * kept, does not fail it. Its recovery is the change a cancel interrupted, or else the last failed
   * item's intent: a done, kept or skipped item has cleared its own.
   */
  private async settleJob(task: Task, failure?: Failure): Promise<void> {
    const { job } = task;
    task.image = undefined;
    job.status = task.halted
      ? 'failed'
      : task.abort.signal.aborted && !task.imagePublished
        ? 'cancelled'
        : failure
          ? 'failed'
          : 'completed';
    job.undoable = !!task.undo.length || !!task.remoteUndo?.length;
    if (task.unproven) job.detail = unprovenNote(task.unproven, job.undoable);
    job.current = undefined;
    const recovery = task.intent ?? failure?.intent;
    if (recovery) job.recovery = recovery;
    task.intent = undefined;
    task.pause.set(false);
    delete job.paused;
    this.emit(task);
    await this.checkpoint(task);
    await this.compact(task);
  }
  /** Without its receipts, no further file change is safe: the job in progress and every pending
   * one fail, keeping their intents for recovery, and the queue empties. A journal that cannot be
   * read stops the queue the same way. A job in progress in another lane stops at its next step,
   * and fails too. */
  private stopAfterReceiptFailure(error: unknown, current?: Task): void {
    for (const task of this.tasks.values())
      if (task === current || isActiveJob(task.job)) {
        // stopped already, when another lane's record failed
        if (task.halted) continue;
        // a job in progress in another lane fails as its lane ends it, so it is still counted
        // as pending until then
        const elsewhere = task !== current && this.actives.has(task);
        task.image = undefined;
        if (!elsewhere) {
          task.job.status = 'failed';
          delete task.job.paused;
        }
        task.job.errors.push({
          path: task.job.current || task.job.destination || task.job.sources[0] || '',
          message:
            'Operation receipts could not be saved. Further file changes were stopped. ' +
            errorMessage(error),
        });
        task.job.recovery = task.intent ?? task.job.recovery;
        task.job.undoable = !!task.undo.length || !!task.remoteUndo?.length;
        this.emit(task);
        if (elsewhere) {
          task.halted = true;
          task.abort.abort();
        }
      }
    this.queue.length = 0;
  }
}
