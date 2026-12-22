/**
 * How long a copy of many small files takes, and where the time goes, without the app around it.
 *
 *   VIEWER_TEST_PRESERVE=1 VIEWER_TEST_NO_REMOVAL=1 node --import tsx tools/copy-benchmark.ts 1000
 *
 * The argument is the number of files, 1 to 10,000. Fixtures and copies are kept.
 */
import assert from 'node:assert/strict';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { temporaryRoot } from '@tools/temporary';
import { OperationLog } from '@/desktop/operations/operation-journal';
import { Operations } from '@/desktop/operations/operations';
import { isActiveJob } from '@/domain/operations/jobs';
import type { OperationJob } from '@/domain/contracts';
import { FileCoordination } from '@/desktop/files/file-coordination';

assert.equal(process.env.VIEWER_TEST_PRESERVE, '1');
assert.equal(process.env.VIEWER_TEST_NO_REMOVAL, '1');
const count = Number(process.argv[2] ?? 1000);
assert.ok(Number.isInteger(count) && count > 0 && count <= 10_000, 'Give a count, 1 to 10,000.');

/** Adds up the time spent in one method, with everything it waits for. */
function timed(owner: object, name: string, totals: Map<string, { calls: number; ms: number }>) {
  const methods = owner as Record<string, (...given: unknown[]) => Promise<unknown>>;
  const original = methods[name]!;
  methods[name] = async function (this: unknown, ...given) {
    const started = performance.now();
    try {
      return await original.apply(this, given);
    } finally {
      const total = totals.get(name) ?? { calls: 0, ms: 0 };
      total.calls++;
      total.ms += performance.now() - started;
      totals.set(name, total);
    }
  };
}

const root = await temporaryRoot('viewer-copy-benchmark-');
const folders = {
  from: path.join(root, 'from'),
  to: path.join(root, 'to'),
  data: path.join(root, 'data'),
};
await Promise.all(Object.values(folders).map((folder) => mkdir(folder)));
const sources = Array.from({ length: count }, (_, index) =>
  path.join(folders.from, `Document ${String(index).padStart(5, '0')}.txt`),
);
for (const [index, file] of sources.entries()) await writeFile(file, `Document ${index}\n`);

const totals = new Map<string, { calls: number; ms: number }>();
timed(OperationLog.prototype, 'append', totals);
timed(FileCoordination.prototype, 'acquire', totals);
timed(Operations.prototype, 'transfer', totals);
timed(Operations.prototype, 'recordMade', totals);

let finish!: (job: OperationJob) => void;
const finished = new Promise<OperationJob>((resolve) => {
  finish = resolve;
});
const operations = new Operations(
  async () => {
    throw new Error('This benchmark moves nothing to the Trash.');
  },
  (job) => {
    if (!isActiveJob(job)) finish(job);
  },
  undefined,
  undefined,
  undefined,
  folders.data,
);
const started = performance.now();
operations.start({ kind: 'copy', sources, destination: folders.to });
const job = await finished;
const milliseconds = performance.now() - started;
await operations.close();
assert.equal(job.status, 'completed', JSON.stringify(job.errors.slice(0, 3)));
assert.equal((await readdir(folders.to)).filter((name) => !name.startsWith('.')).length, count);
console.log(
  JSON.stringify(
    {
      files: count,
      milliseconds: Math.round(milliseconds),
      perFile: Number((milliseconds / count).toFixed(2)),
      parts: Object.fromEntries(
        [...totals].map(([name, { calls, ms }]) => [
          name,
          { calls, perFile: Number((ms / count).toFixed(2)) },
        ]),
      ),
      kept: root,
    },
    null,
    2,
  ),
);
