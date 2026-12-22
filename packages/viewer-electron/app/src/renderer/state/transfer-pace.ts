// How fast this window's copies and moves go, for the time they have left and for the next one.
import type { OperationJob } from '@/domain/contracts';
import { isActiveJob } from '@/domain/operations/jobs';
import { RoutePaces, TransferMeter } from '@/domain/operations/transfer-pace';
import type { TransferLoad } from '@/domain/operations/transfer-pace';
import { hasRemoteLocationScheme, parseRemoteLocation } from '@/domain/remote/location';

const meters = new Map<string, TransferMeter>();
/** Jobs that were paused: their whole time is not what their way takes. */
const held = new Set<string>();
const routes = new RoutePaces();
/** What a drop carried, by the job it started: a job learns each item's size as it reaches it. */
const expected = new Map<string, number>();

/** Tells how many bytes a job carries in all, for the time it has left. */
export function expectBytes(job: string | undefined, bytes: number | undefined): void {
  if (job && bytes) expected.set(job, bytes);
}

/** A job's whole size, once it is known: from its drop, or from its one item on a server. */
export function wholeSize(job: OperationJob): number | undefined {
  const bytes = expected.get(job.id);
  if (bytes !== undefined) return Math.max(bytes, job.bytesDone);
  const remote = [...job.sources, job.destination ?? ''].some(hasRemoteLocationScheme);
  return remote && job.itemsTotal === 1 && job.bytesTotal > 0 ? job.bytesTotal : undefined;
}

/** A place as one end of a way: this Mac, or a server by its saved connection. */
export function transferEnd(location: string): string {
  if (!hasRemoteLocationScheme(location)) return 'mac';
  try {
    return parseRemoteLocation(location).connectionID;
  } catch {
    return 'unknown';
  }
}
const routeOf = (from: string, to: string) => `${from}>${to}`;

/** Follows a job's progress, and keeps what its way took once it has all arrived. */
export function followPace(job: OperationJob, now = performance.now()): void {
  if (job.kind !== 'copy' && job.kind !== 'move') return;
  if (job.paused) {
    // its speed is measured anew once it goes on
    held.add(job.id);
    meters.delete(job.id);
    return;
  }
  if (job.status === 'running') {
    const meter = meters.get(job.id) ?? new TransferMeter(now);
    meters.set(job.id, meter);
    meter.sample(now, job.bytesDone);
    return;
  }
  const wasHeld = held.has(job.id);
  if (!isActiveJob(job)) {
    expected.delete(job.id);
    held.delete(job.id);
  }
  const meter = meters.get(job.id);
  if (!meter) return;
  meters.delete(job.id);
  // a job stopped on a name collision waits for the person: its time is not the way's
  if (job.status !== 'completed' || wasHeld) return;
  const from = transferEnd(job.sources[0] ?? '');
  // a move within one disk or server only renames: it says nothing of how fast bytes go
  if (!job.destination || job.bytesDone <= 0) return;
  routes.record(
    routeOf(from, transferEnd(job.destination)),
    { items: job.itemsDone, bytes: job.bytesDone },
    (now - meter.started) / 1000,
  );
}

/** A running job's speed in bytes a second, and the seconds left when its size is known. */
export function jobPace(
  job: OperationJob,
  now = performance.now(),
): { speed: number; secondsLeft?: number } | undefined {
  const speed =
    job.status === 'running' && !job.paused ? meters.get(job.id)?.speed(now) : undefined;
  if (!speed) return undefined;
  const whole = wholeSize(job);
  return {
    speed,
    ...(whole === undefined ? {} : { secondsLeft: Math.max(0, whole - job.bytesDone) / speed }),
  };
}

/** The seconds a load would take between two places, from the jobs that went that way. */
export const transferSeconds = (from: string, to: string, load: TransferLoad): number | undefined =>
  routes.seconds(routeOf(from, to), load);
