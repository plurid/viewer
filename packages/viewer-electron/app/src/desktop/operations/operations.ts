import path from 'node:path';
import type {
  CollisionDecision,
  FileEntry,
  OperationJob,
  OperationProgress,
  OperationRequest,
} from '@/domain/contracts';
import { MAX_TEXT_BYTES } from '@/domain/editing/documents';
import { errorMessage } from '@/domain/errors';
import type { FileChange } from '@/domain/files/changes';
import { MAX_CLIPBOARD_IMAGE_BYTES, checkClipboardImageSize } from '@/domain/files/clipboard';
import { sourceVersion } from '@/domain/files/inspection';
import type { ObservedOperationLink } from '@/domain/files/relationships';
import type { TrashOrigin } from '@/domain/files/trash';
import { canPause, isActiveJob } from '@/domain/operations/jobs';
import type { RemoteOperationRequest, RemoteTransferRequest } from '@/domain/remote/contracts';
import { parseRemoteLocation, remoteName } from '@/domain/remote/location';
import { absolute, validName } from '@/desktop/files/filesystem';
import { assertLocalPath } from '@/desktop/files/local-path';
import { ProtectedPaths } from '@/desktop/files/protected-paths';
import type { ReceiptAccess } from '@/desktop/native/macos-files';
import type { ReviewedFile } from '@/desktop/native/reviewed-file';
import type { TransformExecutor } from '@/desktop/transforms/transforms';
import { agentOperation, requirePersonForRemoval, type OperationActor } from './actor';
import type { AdministratorCopy } from './administrator-copy';
import { unavailableAdministratorCopy } from './administrator-copy';
import { ArchivePasswords } from './archive-passwords';
import { Collisions } from './collisions';
import { singleOutput } from './destinations';
import type { DiskImageMaker } from './disk-images';
import { unavailableDiskImages } from './disk-images';
import { publish } from './file-transfer';
import { unavailableConverter, type ImageConverter } from './image-convert';
import { restoredTask } from './interrupted-jobs';
import { ItemOutputs } from './item-outputs';
import { JobQueue } from './job-queue';
import { JobRecords } from './job-records';
import {
  checkedRequest,
  assertLocalOperation,
  refuseReserved,
  remoteJob,
  transferPlace,
  transferSources,
} from './job-request';
import { hasEnded, newTask, type Task } from './job-task';
import { JobUndo } from './job-undo';
import type { LocalFiles } from './local-files';
import { LocalJobs } from './local-jobs';
import { LocalTransfer } from './local-transfer';
import { observedLinks } from './observed-links';
import { remoteStepPlaces } from './operation-journal';
import { Publication } from './publication';
import type { RemoteExecutor } from './remote-executor';
import { RemoteTransfers } from './remote-transfer';
import type { RemoteTransfersOptions } from './remote-transfer';
import { ServerJobs } from './server-jobs';
import { ServerTransfers, type ServerServices } from './server-transfers';
import { StagedOutputs } from './staged-outputs';
import { sha256, TextSaves, type ReadText } from './text-saves';
import { TrashMoves } from './trash-moves';
import { TrashProvenance } from './trash-provenance';
import { matchesMadeStep, trashOriginsOf } from './undo-steps';

export type { OperationActor } from './actor';

/**
 * The one owner of file jobs: it accepts requests, keeps the history and offers Undo and Redo. When
 * a job runs is the queue's (`job-queue.ts`), what its items change is `local-jobs.ts` and
 * `server-jobs.ts`, and what is recorded of it is `job-records.ts`.
 */
export class Operations {
  private tasks = new Map<string, Task>();
  private readonly queue = new JobQueue({
    load: () => this.load(),
    run: (task) => (task.remoteUndo ? this.serverJobs.run(task) : this.localJobs.run(task)),
    stopAll: (error, current) => this.stopAfterReceiptFailure(error, current),
  });
  private readonly collisions: Collisions;
  /** Passwords for archives, each held in memory until its job takes it. */
  readonly archivePasswords = new ArchivePasswords();
  /** Each job's Undo in progress, which a second Undo of it joins. */
  private undoing = new Map<string, Promise<void>>();
  private readonly records: JobRecords;
  private readonly files: LocalFiles;
  private readonly provenance: TrashProvenance;
  private readonly publication: Publication;
  private readonly localJobs: LocalJobs;
  private readonly serverJobs: ServerJobs;
  private readonly jobUndo: JobUndo;
  /** Empty in a build without server connections. */
  private readonly servers: ServerServices = {};
  private readonly textSaves: TextSaves;
  private loaded?: Promise<void>;
  constructor(
    trash: LocalFiles['trash'],
    changed: (job: OperationJob) => void,
    progressed: (progress: OperationProgress) => void = () => {},
    filesChanged: (changes: FileChange[]) => void = () => {},
    access: LocalFiles['access'] = async () => {},
    dataPath?: string,
    receiptAccess: ReceiptAccess = async (_receipt, work) => work(),
    private notice: (message: string) => void = () => {},
    protection = new ProtectedPaths(),
    images: ImageConverter = unavailableConverter,
    private transforms?: TransformExecutor,
    diskImages: DiskImageMaker = unavailableDiskImages,
    private administrator: AdministratorCopy = unavailableAdministratorCopy,
  ) {
    this.records = new JobRecords(dataPath, changed, progressed);
    this.collisions = new Collisions(this.queue, this.records);
    this.files = { access, trash, receiptAccess };
    this.provenance = new TrashProvenance(dataPath, (message) => this.notice(message));
    const { files, records, provenance, collisions, servers } = this;
    const trashMoves = new TrashMoves(files, records, provenance);
    this.publication = new Publication(files, records, protection, trashMoves, provenance);
    const { publication } = this;
    const outputs = new ItemOutputs(
      files,
      records,
      new StagedOutputs(files, records, publication),
      new LocalTransfer(files, records, publication),
      { archivePasswords: this.archivePasswords, images, transforms, diskImages, administrator },
    );
    this.localJobs = new LocalJobs(
      files,
      records,
      protection,
      collisions,
      trashMoves,
      publication,
      outputs,
      administrator,
      filesChanged,
    );
    this.serverJobs = new ServerJobs(
      records,
      collisions,
      new ServerTransfers(files, records, protection, collisions, trashMoves, publication, servers),
      servers,
    );
    this.jobUndo = new JobUndo(files, records, publication, provenance, servers, filesChanged);
    this.textSaves = new TextSaves(files, records, publication);
  }
  /** Server connections exist in this build: jobs on a server run through `executor`. */
  useRemote(executor: RemoteExecutor, transfers: Partial<RemoteTransfersOptions> = {}): void {
    this.servers.executor = executor;
    this.servers.transfers = new RemoteTransfers(executor, {
      access: (files) => this.files.access(files),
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
  private async restore(): Promise<void> {
    await this.provenance.load();
    for (const receipt of await this.records.load((message) => this.notice(message))) {
      if (this.tasks.has(receipt.job.id)) continue;
      const task = restoredTask(receipt, this.queue.pauseSwitch());
      this.tasks.set(task.job.id, task);
      this.records.restored(task);
    }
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
    await this.files.access([file]);
    return matchesMadeStep(step, file);
  }
  /** Clearing finished notifications preserves receipts, recovery paths and Undo. */
  async dismiss(ids: readonly string[]): Promise<void> {
    await this.load();
    for (const id of new Set(ids)) {
      const task = this.tasks.get(id);
      if (!task || isActiveJob(task.job) || task.job.dismissed || this.undoing.has(id)) continue;
      task.job.dismissed = true;
      this.records.emit(task);
    }
    await this.records.checkpoint();
  }
  /** Exact native Trash receipts only; a filename alone never proves an origin. */
  async trashOrigins(): Promise<TrashOrigin[]> {
    await this.load();
    const byFile = new Map<string, TrashOrigin>();
    for (const origin of await this.provenance.list())
      byFile.set(origin.file.normalize('NFC'), origin);
    for (const task of this.tasks.values()) {
      for (const origin of trashOriginsOf(task)) byFile.set(origin.file.normalize('NFC'), origin);
    }
    return [...byFile.values()];
  }
  observedLinks(): ObservedOperationLink[] {
    return observedLinks(this.tasks.values());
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
    if (!this.servers.executor)
      throw Object.assign(new Error('Server connections are not available in this build.'), {
        code: 'VIEWER_REMOTE_DISABLED',
      });
    this.queue.assertOpen();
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
    this.queue.add(task);
    return task.job.id;
  }

  /**
   * A copy or a move between this Mac and a server, or between servers or folders of one. Its items
   * are on one side, and at least one side is a server; a selected item inside another selected
   * one goes with it. Like every job on a server, it is the person's own.
   */
  private startTransfer(request: RemoteTransferRequest): string {
    const sources = transferSources(request);
    this.endRedo();
    const task = this.add(
      { kind: request.type, sources, destination: transferPlace(request.destination) },
      sources.length,
    );
    task.remoteUndo = [];
    this.queue.add(task);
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
    while (isActiveJob(task.job)) await this.queue.change();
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
    this.queue.assertOpen();
    refuseReserved(request);
    if (!redo) this.endRedo();
    const checked = checkedRequest(request, {
      actor,
      administrator: this.administrator,
      transforms: !!this.transforms,
    });
    const { roots, checks } = checked;
    request = checked.request;
    // A PDF is one output from every source; other conversions create one file per image.
    const task = this.add(
      { ...request, sources: roots, ...(image ? { imageBytes: image.length } : {}) },
      singleOutput(request) ? 1 : roots.length,
    );
    task.reviews = checks;
    task.image = image;
    task.reviewedFile = reviewedFile;
    if (actor === 'agent' || agentOperation()) task.actor = 'agent';
    this.queue.add(task);
    return task.job.id;
  }
  /** A new operation ends earlier Redo offers, as in other applications. */
  private endRedo(): void {
    for (const task of this.tasks.values())
      if (task.redo) {
        task.redo = undefined;
        task.job.redoable = false;
        this.records.emit(task);
      }
  }
  /** A job for `request`, announced and kept with the history. */
  private add(request: OperationRequest, itemsTotal: number): Task {
    const task = newTask(request, itemsTotal, this.queue.pauseSwitch());
    this.tasks.set(task.job.id, task);
    this.records.emit(task);
    // Completed history is bounded on its own: a large queued batch must not discard
    // earlier Undo receipts, and pending work, including collision decisions, is never dropped.
    if (this.tasks.size > 100) {
      let retained = [...this.tasks.values()].filter(hasEnded).length;
      const evictedOrigins: TrashOrigin[] = [];
      for (const [id, old] of this.tasks) {
        if (retained <= 100) break;
        if (!hasEnded(old)) continue;
        evictedOrigins.push(...trashOriginsOf(old));
        this.tasks.delete(id);
        retained--;
        this.records.forget(old);
      }
      if (evictedOrigins.length) void this.provenance.keep(evictedOrigins);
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
  async writeText(file: string, text: string, expected?: ReadText): Promise<OperationJob> {
    requirePersonForRemoval();
    this.queue.assertOpen();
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
    let failure: unknown;
    await this.exclusive(
      async () => {
        failure = await this.textSaves.run(task, file, bytes, expected);
      },
      () => [file],
    );
    if (failure) throw failure;
    return structuredClone(task.job);
  }
  cancel(id: string): void {
    const task = this.tasks.get(id);
    if (!task || hasEnded(task)) return;
    if (task.imagePublished) return;
    task.abort.abort();
    task.image = undefined;
    if (task.request.imageBytes !== undefined && task.job.status === 'queued') {
      this.queue.withdraw(task);
      task.job.status = 'cancelled';
      this.records.emit(task);
      this.records.recordUnstarted(task);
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
    if (!paused) while (this.queue.exclusiveRuns) await this.queue.change();
    // it may have ended meanwhile, or another window may have answered first
    if (!canPause(task.job) || task.pause.paused === paused) return;
    task.pause.set(paused);
    if (paused) task.job.paused = true;
    else delete task.job.paused;
    this.records.emit(task);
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
    await this.queue.without(involves);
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
      if (hasEnded(task)) task.job.undoable = !!kept.length;
      this.records.emit(task);
      await this.records.checkpoint(task);
    }
    await this.provenance.left(file);
  }
  resolve(id: string, decision: CollisionDecision, applyAll: boolean, revision: number): void {
    requirePersonForRemoval();
    this.collisions.answer(this.tasks.get(id), decision, applyAll, revision);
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
    return jobs + this.queue.exclusiveWork;
  }
  /** Resolves once nothing is pending; a job waiting at its prompt waits for its answer. */
  async drained(): Promise<void> {
    // whoever waits for the jobs to end wants the paused ones to go on
    for (const { job } of this.tasks.values()) if (job.paused) await this.pause(job.id, false);
    while (this.pendingCount() > 0) await this.queue.end();
  }
  async close(): Promise<void> {
    this.queue.stop();
    for (const task of this.tasks.values()) this.cancel(task.job.id);
    await this.queue.ended();
    await this.records.flush();
    await this.provenance.close();
  }
  undo(id: string): Promise<void> {
    requirePersonForRemoval();
    // a second ⌘Z while the first Undo waits would fail: the job is no longer undoable once it ran
    let undoing = this.undoing.get(id);
    if (!undoing) {
      undoing = this.load()
        .then(() =>
          this.exclusive(
            async () => this.jobUndo.run(this.tasks.get(id)),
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
            this.records.emit(task);
            await this.records.checkpoint(task);
            if (!task.job.undoable) await this.records.compact(task);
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
    this.records.emit(task);
    return this.startOperation(request, true, task.reviewedFile);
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
    return this.queue.exclusive(
      () =>
        work((source, destination, guard, signal) =>
          publish(source, destination, this.files.access, undefined, guard, signal),
        ),
      footprint,
    );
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
        const elsewhere = task !== current && this.queue.isInProgress(task);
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
        this.records.emit(task);
        if (elsewhere) {
          task.halted = true;
          task.abort.abort();
        }
      }
    this.queue.clear();
  }
}
