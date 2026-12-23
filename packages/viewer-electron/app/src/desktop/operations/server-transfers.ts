import path from 'node:path';
import { errorMessage } from '@/domain/errors';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import { lostOnServer, transferSide } from '@/domain/remote/transfer';
import { assertLocalPath } from '@/desktop/files/local-path';
import type { ProtectedPaths } from '@/desktop/files/protected-paths';
import type { Collisions } from './collisions';
import { reportRenameRecovery, settleJob, type Failure } from './job-outcome';
import { ReceiptFailure, type JobRecords } from './job-records';
import { checkCancelled, type Task } from './job-task';
import type { LocalFiles } from './local-files';
import type { Publication } from './publication';
import { RemoteCopyFailure, type RemoteExecutor } from './remote-executor';
import type { RemoteTransfers, TransferHooks } from './remote-transfer';
import { disposeStage } from './staged-outputs';
import { privateStage } from './staging';
import type { TrashMoves } from './trash-moves';
import { recordMade, serverSteps } from './undo-steps';

/** What runs a job's steps on a server; both are there in a build that has server connections. */
export interface ServerServices {
  /** Runs the steps of a job on a server, in a build that has server connections. */
  executor?: RemoteExecutor;
  /** Copies and moves between this Mac and a server, and between servers. */
  transfers?: RemoteTransfers;
}

/** Copies and moves with a server on at least one side. */
export class ServerTransfers {
  constructor(
    private files: LocalFiles,
    private records: JobRecords,
    private protection: ProtectedPaths,
    private collisions: Collisions,
    private trashMoves: TrashMoves,
    private publication: Publication,
    private servers: ServerServices,
  ) {}

  /**
   * A copy or a move between this Mac and a server, or between servers (ADR 0023): each item in
   * turn, as a job of this Mac runs them. Every copy is made under a hidden or private name, checked,
   * and only then given its own; a move then puts its original in the Trash of its own side, and
   * never deletes it. An item refused before anything was made names no places to look at; the part
   * of a copy that did not finish is in a Trash, or named where it stays.
   */
  async run(task: Task): Promise<void> {
    const { job, request } = task;
    job.status = 'running';
    this.records.emit(task);
    let failure: Failure | undefined;
    for (const source of request.sources) {
      const priorErrors = job.errors.length;
      try {
        await task.pause.wait(task.abort.signal);
        const transfers = this.servers.transfers;
        if (!transfers) throw new Error('Server connections are not available in this build.');
        job.current = source;
        this.records.progress(task);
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
          else reportRenameRecovery(task, error, source);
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
      this.records.progress(task);
      await this.records.checkpoint(task, false);
    }
    await settleJob(this.records, task, failure);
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
        await this.records.checkpoint(task);
      },
      collide: (place, replaceable) => this.collisions.onServer(task, place, replaceable, source),
      steps: serverSteps(this.records, task),
      sized: (bytes) => {
        size += bytes;
        job.bytesTotal += bytes;
        this.records.progress(task);
      },
      copied: (bytes) => {
        job.bytesDone = before + bytes;
        this.records.progress(task);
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
        this.records.progress(task);
      }
      return placed;
    };
    if (!hasRemoteLocationScheme(source))
      return this.uploadItem(task, transfers, source, destination, move, hooks).then(whole);
    if (!hasRemoteLocationScheme(destination))
      return this.downloadItem(task, transfers, source, destination, move, hooks).then(whole);
    return this.serverItem(task, transfers, source, destination, move, hooks).then(whole);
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
    await this.files.access([source]);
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
    await this.records.checkpoint(task);
    if (move) {
      try {
        await transfers.checkMac(mac);
        task.intent = { source };
        await this.records.checkpoint(task);
        await this.trashMoves.move(task, source);
      } catch (error) {
        if (error instanceof ReceiptFailure || task.abort.signal.aborted) throw error;
        throw movedAsCopy(error);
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
    await this.files.access([folder]);
    const server = await transfers.readServer(source, move, task.abort.signal, task.pause);
    const named = path.join(folder, server.name);
    await transfers.checkMacNames(server, named, move);
    hooks.sized(Number(server.bytes));
    const resolved = await this.collisions.target(task, source, named, server.kind === 'directory');
    if (!resolved) return undefined;
    const destination = resolved.path;
    checkCancelled(task);
    await this.files.access([destination]);
    const stage = await privateStage(folder, '.viewer-transfer-', this.files.trash);
    const staging = stage.file;
    task.intent = { source, destination, staging };
    try {
      await this.records.checkpoint(task);
      // a move removes nothing, but its copy is on permanent storage before the original goes
      await transfers.download(server, staging, move, hooks);
      checkCancelled(task);
      await this.publication.publish(task, staging, destination, resolved.replaces);
    } finally {
      await disposeStage(task, stage);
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
    await recordMade(task, destination);
    await this.records.checkpoint(task);
    if (move) {
      try {
        task.remoteUndo!.push((await transfers.trashOriginal(server, hooks)).step);
      } catch (error) {
        if (error instanceof ReceiptFailure || task.abort.signal.aborted) throw error;
        throw movedAsCopy(error);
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
    await this.records.checkpoint(task);
    if (move) {
      try {
        task.remoteUndo!.push((await transfers.trashOriginal(server, hooks)).step);
      } catch (error) {
        if (error instanceof ReceiptFailure || task.abort.signal.aborted) throw error;
        throw movedAsCopy(error);
      }
    }
    return change.destination;
  }
}
/**
 * A move whose original could not go to its Trash ends as a copy: both items stay, and the job
 * says so. The copy keeps its Undo.
 */
function movedAsCopy(error: unknown): Error {
  return new Error(
    `${errorMessage(error).replace(/\.?$/, '.')} The copy is in place, and the original stays where it was.`,
  );
}
