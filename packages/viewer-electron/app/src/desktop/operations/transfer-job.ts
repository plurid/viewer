import { fileCoordination } from '@/desktop/files/file-coordination';
import type { TransferJob } from './file-transfer';
import type { JobRecords } from './job-records';
import { checkCancelled, type Task } from './job-task';

/** What the copy of a job's item asks and reports: cancel, pause and the bytes it has done. */
export function transferJob(task: Task, records: JobRecords): TransferJob {
  return {
    check: () => checkCancelled(task),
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
      records.progress(task);
    },
  };
}
