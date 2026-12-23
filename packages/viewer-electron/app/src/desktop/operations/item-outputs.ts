import { constants } from 'node:fs';
import { access, mkdir, open } from 'node:fs/promises';
import path from 'node:path';
import { archiveExtension } from '@/domain/operations/archives';
import { diskImageExtension, diskImageVolumeName } from '@/domain/operations/disk-images';
import { fileCoordination } from '@/desktop/files/file-coordination';
import type { Replaced } from '@/desktop/files/item-identity';
import { lstat } from '@/desktop/files/stats';
import { macFiles } from '@/desktop/native/macos-files';
import type { TransformExecutor } from '@/desktop/transforms/transforms';
import type { AdministratorCopy } from './administrator-copy';
import { addToArchive, createArchive, extractArchive } from './archive-jobs';
import type { ArchivePasswords } from './archive-passwords';
import type { DiskImageMaker } from './disk-images';
import type { ImageConverter } from './image-convert';
import type { JobRecords } from './job-records';
import { checkCancelled, type Task } from './job-task';
import type { LocalFiles } from './local-files';
import type { LocalTransfer } from './local-transfer';
import { checkPins } from './review-checks';
import type { Produced, StagedOutputs, Statistics } from './staged-outputs';

/** What makes the outputs that are more than a copy, as far as this build has them. */
export interface OutputTools {
  archivePasswords: ArchivePasswords;
  images: ImageConverter;
  transforms?: TransformExecutor;
  diskImages: DiskImageMaker;
  administrator: AdministratorCopy;
}

/** Makes the output of a job's item, by the job's kind, at a name already decided. */
export class ItemOutputs {
  constructor(
    private files: LocalFiles,
    private records: JobRecords,
    private staged: StagedOutputs,
    private transfer: LocalTransfer,
    private tools: OutputTools,
  ) {}

  /** Makes an item's output at `destination`, by kind. */
  async make(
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
        await this.tools.administrator.copy(source, destination);
        task.job.detail = 'Undo is not offered: only an administrator can change this folder.';
        return {};
      case 'convert':
        return this.convertItem(task, source, destination, replaced);
      default:
        return { movedInPlace: await this.transfer.run(task, source, destination, move, replaced) };
    }
  }
  /** A picture's final name is published only after its complete staged contents are synced. */
  private writeImage(task: Task, destination: string): Promise<Produced> {
    return this.staged.make(
      task,
      '',
      destination,
      { prefix: '.viewer-image-' },
      async (staging) => {
        await this.createNew(task, staging, async (file) => {
          checkCancelled(task);
          const image = task.image!;
          const output = await open(file, 'wx', 0o644);
          try {
            await output.writeFile(image, { signal: task.abort.signal });
            checkCancelled(task);
            await output.sync();
            checkCancelled(task);
            task.job.bytesDone = image.length;
            task.job.bytesTotal = image.length;
          } finally {
            task.image = undefined;
            await output.close();
          }
        });
        return {};
      },
    );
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
        checkCancelled(task);
        const actual = fileCoordination.path(destination);
        await this.files.access([actual]);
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
    return this.staged.make(task, source, destination, staged, async (staging) => {
      await fileCoordination.run(
        [
          { path: source, mode: 'metadata' },
          { path: staging, mode: 'write' },
        ],
        async (signal) => {
          signal?.throwIfAborted();
          await this.files.access([fileCoordination.path(source), fileCoordination.path(staging)]);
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
    return this.staged.make(task, source, destination, staged, async (staging) => {
      const work = {
        signal: task.abort.signal,
        access: this.files.access,
        mark:
          process.platform === 'darwin'
            ? (archive: string, file: string) => !!macFiles().copyQuarantine?.(archive, file)
            : undefined,
        progress: (file: string, done: number, total: number) => {
          job.current = file;
          job.detail = undefined;
          job.bytesDone = done;
          job.bytesTotal = total;
          this.records.progress(task);
        },
      };
      // a large archive takes a while before its first file
      job.current = source || request.sources[0];
      job.detail = request.kind === 'extract' ? 'Reading the archive' : 'Reading the files';
      this.records.progress(task);
      const password =
        request.passwordTicket === undefined
          ? undefined
          : this.tools.archivePasswords.take(request.passwordTicket);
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
    return this.staged.make(task, source, destination, staged, async (staging) => {
      if (!(await lstat(source)).isDirectory())
        throw new Error('A disk image is made from a folder.');
      job.current = source;
      job.detail = 'Reading the folder';
      this.records.progress(task);
      await this.tools.diskImages.create(
        source,
        staging,
        {
          format: request.imageFormat!,
          volumeName: diskImageVolumeName(path.basename(destination)),
        },
        {
          signal: task.abort.signal,
          access: this.files.access,
          progress: (fraction) => {
            job.progress = Math.max(job.progress || 0, Math.min(1, fraction));
            job.detail = 'Writing the image';
            this.records.progress(task);
          },
        },
      );
      await checkPins(task, source, this.files.access);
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
            await checkPins(task, source, this.files.access);
            await this.tools.transforms?.validateReview?.(
              transform,
              source ? [source] : request.sources,
            );
          }
        : undefined,
    };
    const progress = (fraction: number, detail: string) => {
      job.progress = Math.max(
        job.progress || 0,
        (job.itemsDone + Math.max(0, Math.min(1, fraction))) / Math.max(1, job.itemsTotal),
      );
      job.detail = detail;
      this.records.progress(task);
    };
    return this.staged.make(task, source, destination, staged, async (staging) => {
      const inputs = source ? [source] : request.sources;
      await this.files.access([...inputs, staging]);
      job.current = source || destination;
      if (!transform) {
        await this.tools.images.convert(request.conversion!, inputs, staging, task.abort.signal);
        return {};
      }
      const result = await this.tools.transforms!.execute(
        transform,
        inputs,
        staging,
        task.abort.signal,
        progress,
        request.preparedTransforms?.find((candidate) => candidate.path === source)?.id,
      );
      if (!result) return {};
      if ('correction' in result) return { correction: result.correction };
      await checkPins(task, source, this.files.access);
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
    await this.records.checkpoint(task);
    this.records.progress(task);
    return 'kept';
  }
}
