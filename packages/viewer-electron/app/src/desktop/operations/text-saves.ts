import path from 'node:path';
import { createHash } from 'node:crypto';
import { open, readFile } from 'node:fs/promises';
import { textChangedCode } from '@/domain/editing/documents';
import { errorMessage } from '@/domain/errors';
import { sameSourceVersion, sourceVersion, type SourceVersion } from '@/domain/files/inspection';
import { fileCoordination } from '@/desktop/files/file-coordination';
import { keepMetadata } from '@/desktop/files/file-metadata';
import { entry } from '@/desktop/files/filesystem';
import { pinReplacement } from '@/desktop/files/item-identity';
import { lstat } from '@/desktop/files/stats';
import type { JobRecords } from './job-records';
import { checkCancelled, type Task } from './job-task';
import type { LocalFiles } from './local-files';
import type { Publication } from './publication';
import { disposeStage } from './staged-outputs';
import { privateStage } from './staging';
import { addMadeStep } from './undo-steps';

/** What a text's editor read before it was changed; a save over anything else is refused. */
export interface ReadText {
  version: SourceVersion;
  sha256?: string;
}
const changedOnDisk = () =>
  Object.assign(
    new Error('The file changed on disk since it was opened. Reload it, or save over it.'),
    { code: textChangedCode },
  );
export const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

/** Writes the text of an editor to its file, as the one step of a job of its own. */
export class TextSaves {
  constructor(
    private files: LocalFiles,
    private records: JobRecords,
    private publication: Publication,
  ) {}

  /** Runs the job to its end and records it. Resolves with why it failed, if it did. */
  async run(
    task: Task,
    file: string,
    bytes: Buffer,
    expected: ReadText | undefined,
  ): Promise<unknown> {
    const folder = path.dirname(file);
    const { job } = task;
    let failure: unknown;
    job.status = 'running';
    job.current = file;
    this.records.emit(task);
    let stage: Awaited<ReturnType<typeof privateStage>> | undefined;
    try {
      checkCancelled(task);
      if (expected) {
        await this.files.access([file, folder]);
        const existing = await lstat(file);
        if (existing.isSymbolicLink())
          throw new Error('This is a symbolic link: save to the file it points to.');
        if (!existing.isFile()) throw new Error('Only a regular file can be saved over.');
        if (!sameSourceVersion(expected.version, sourceVersion(await entry(file))))
          throw changedOnDisk();
        if (expected.sha256 && sha256(await readFile(file)) !== expected.sha256)
          throw changedOnDisk();
        stage = await privateStage(folder, '.viewer-save-', this.files.trash);
        task.intent = { source: file, destination: file, staging: stage.file };
        await this.records.checkpoint(task);
        const output = await open(stage.file, 'wx', 0o600);
        try {
          await output.writeFile(bytes);
          await keepMetadata(file, output);
          await output.sync();
        } finally {
          await output.close();
        }
        checkCancelled(task);
        // the version read goes to the Trash, pinned to what was checked above
        await this.publication.publish(task, stage.file, file, pinReplacement(existing));
      } else {
        await this.files.access([file]);
        task.intent = { source: '', destination: file };
        await this.records.checkpoint(task);
        await fileCoordination.run(
          [{ path: file, mode: 'write' }],
          async (signal) => {
            signal?.throwIfAborted();
            checkCancelled(task);
            const actual = fileCoordination.path(file);
            await this.files.access([actual]);
            // Exclusive creation: an item that appeared meanwhile is never touched.
            const output = await open(actual, 'wx', 0o644).catch((error: NodeJS.ErrnoException) => {
              if (error.code === 'EEXIST')
                throw new Error(`${path.basename(file)} already exists. Choose another name.`);
              throw error;
            });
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
      await addMadeStep(task, file);
      job.completed.push({ source: expected ? file : '', destination: file });
      task.intent = undefined;
    } catch (error) {
      failure = error;
      job.errors.push({ path: file, message: errorMessage(error).slice(0, 4000) });
    } finally {
      if (stage) await disposeStage(task, stage);
    }
    job.itemsDone = 1;
    job.status = task.abort.signal.aborted ? 'cancelled' : failure ? 'failed' : 'completed';
    job.undoable = !!task.undo.length;
    job.current = undefined;
    if (task.intent) job.recovery = task.intent;
    task.intent = undefined;
    this.records.emit(task);
    await this.records.checkpoint(task);
    await this.records.compact(task);
    return failure;
  }
}
