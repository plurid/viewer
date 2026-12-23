import path from 'node:path';
import { realpath } from 'node:fs/promises';
import type { OperationRequest } from '@/domain/contracts';
import { hasRemoteLocationScheme, parseRemoteLocation } from '@/domain/remote/location';
import { containsPath } from '@/desktop/files/containment';
import type { Task } from './job-task';

/** A copy or a move between this Mac and a server, or between two servers. */
export function crossesToServer({ request }: { request: OperationRequest }): boolean {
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
export interface MacFootprint extends MovedPaths {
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
/**
 * The lanes a job runs in: this Mac's for its paths here, and one for each server it names. Two
 * jobs that share no lane share no source, so neither reads or changes what the other does.
 */
function lanesOf({ request }: Task): string[] {
  const lanes = new Set<string>();
  for (const file of [...request.sources, request.destination ?? ''])
    if (file)
      lanes.add(
        hasRemoteLocationScheme(file) ? 'server:' + parseRemoteLocation(file).connectionID : 'mac',
      );
  return lanes.size ? [...lanes] : ['mac'];
}
/**
 * The first queued job that may start now: it is in the way of no job in progress, nor of a job
 * queued before it (`inTheWay`), so jobs that share what they change keep the order they were
 * asked in.
 */
export function startable(actives: Iterable<Task>, queue: readonly Task[]): Task | undefined {
  const before = [...actives];
  for (const task of queue) {
    if (!before.some((other) => inTheWay(task, other))) return task;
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
function inTheWay(one: Task, other: Task): boolean {
  const lanes = lanesOf(other);
  const shared = lanesOf(one).filter((lane) => lanes.includes(lane));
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
/** Learns what each of these jobs reads or changes on this Mac, once per job. */
export async function learnFootprints(tasks: readonly Task[]): Promise<void> {
  for (const task of tasks)
    if (!task.onMac && lanesOf(task).includes('mac')) task.onMac = await macFootprint(task.request);
}
/** What a job reads or changes: its sources and destination, the folder a rename, duplicate,
 * alias or conversion writes into, and the paths its prompt asks about. */
function footprint({ request, job }: Task): string[] {
  const besideSources = ['rename', 'duplicate', 'alias', 'convert'].includes(request.kind);
  return [
    ...request.sources,
    ...(besideSources ? request.sources.map((file) => path.dirname(file)) : []),
    request.destination ?? '',
    job.collision?.source ?? '',
    job.collision?.destination ?? '',
  ].filter(Boolean);
}
/**
 * Whether exclusive work over `footprint` may run while the jobs in progress wait at their
 * prompts or are paused: every one of them, in every lane, since a job at work in any lane keeps
 * it waiting.
 */
export function besidePrompts(
  actives: readonly Task[],
  queue: readonly Task[],
  paths: string[],
): boolean {
  if (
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
  const own = paths.filter(Boolean).map(key);
  const related = (file: string) => {
    const other = key(file);
    return own.some(
      (mine) =>
        mine === other || mine.startsWith(other + path.sep) || other.startsWith(mine + path.sep),
    );
  };
  return [...actives, ...queue].every((task) => {
    if (!task.pause.resting) return !footprint(task).some(related);
    const { sources, destination } = task.request;
    const rests = {
      sources: sources.map(key),
      destination: destination === undefined ? undefined : key(destination),
    };
    return besideRest(rests, { sources: own });
  });
}
