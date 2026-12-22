/**
 * Removes the temporary folders a test run made, once the run is over (AGENTS.md, standing
 * exception of 2026-12-22). It is the one place in tests and tools that deletes permanently, so it
 * works from proof and not from names: a folder is removed only while it is still the very folder
 * this file's record says a run created. Anything in doubt is left where it is and named.
 *
 * A run that passed removes its own folders. One that failed leaves them for a look; a later run
 * removes them once they are `keptDays` old. `VIEWER_TEST_KEEP=1` keeps a run's folders for good.
 * Folders of tools that did not start a run here, such as films and benchmarks, are never recorded.
 */
import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import {
  appendFileSync,
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  type BigIntStats,
} from 'node:fs';
import { chmod, lstat, readdir, rmdir, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const keptDays = 3;
const day = 24 * 60 * 60 * 1000;
/** `mkdtemp` ends a name with six characters of its own; no folder of a person's is named so. */
const madeName = /^viewer-[\w.-]*-[A-Za-z0-9]{6}$/;

export interface FolderRecord {
  run: string;
  path: string;
  device: string;
  inode: string;
  /** Creation time in nanoseconds: an inode number is used again, with another one. */
  born: string;
  /** When it was recorded, in milliseconds. */
  made: number;
}
export interface Cleanup {
  removed: string[];
  kept: { path: string; reason: string }[];
}

const recordFile = () => path.join(os.tmpdir(), 'viewer-test-folders.jsonl');
const account = () => BigInt(process.getuid?.() ?? -1);

function temporaryParents(): string[] {
  const parents = new Set<string>();
  for (const parent of [os.tmpdir(), '/private/tmp', '/tmp'])
    try {
      parents.add(realpathSync.native(parent));
    } catch {
      // a parent that is not there holds no folder of a run
    }
  return [...parents];
}

/** Why `folder` is not one this file may remove, or nothing. */
function unsuitable(folder: string, info: BigIntStats): string | undefined {
  if (!path.isAbsolute(folder) || path.normalize(folder) !== folder) return 'not a plain path';
  if (!temporaryParents().includes(path.dirname(folder)))
    return 'not directly in the system’s temporary folder';
  if (!madeName.test(path.basename(folder))) return 'not named as a test folder';
  if (info.isSymbolicLink() || !info.isDirectory()) return 'not a folder';
  if (info.uid !== account()) return 'another account’s folder';
  return undefined;
}

/** Starts a run: the folders made from here on, also by its child processes, belong to it. */
export function startTestRun(): string {
  const run = crypto.randomUUID();
  process.env.VIEWER_TEST_RUN = run;
  return run;
}

/** Records a folder this process has just made. False when no run is on, or it is to be kept. */
export function recordFolder(folder: string): boolean {
  const run = process.env.VIEWER_TEST_RUN;
  if (!run || process.env.VIEWER_TEST_KEEP === '1') return false;
  const actual = realpathSync.native(folder);
  const info = lstatSync(actual, { bigint: true });
  // inside the run's own folder, which goes as one
  if (unsuitable(actual, info)) return false;
  const record: FolderRecord = {
    run,
    path: actual,
    device: String(info.dev),
    inode: String(info.ino),
    born: String(info.birthtimeNs),
    made: Date.now(),
  };
  appendFileSync(recordFile(), JSON.stringify(record) + '\n', { mode: 0o600 });
  return true;
}

function isRecord(value: unknown): value is FolderRecord {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return (
    ['run', 'path', 'device', 'inode', 'born'].every((key) => typeof item[key] === 'string') &&
    typeof item.made === 'number'
  );
}

/** The records, only from a file that is this account's alone to write. */
function records(): FolderRecord[] {
  let file: number;
  try {
    file = openSync(recordFile(), constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    return [];
  }
  try {
    const info = fstatSync(file, { bigint: true });
    if (!info.isFile() || info.uid !== account() || (info.mode & 0o022n) !== 0n) return [];
    return readFileSync(file, 'utf8')
      .split('\n')
      .flatMap((line) => {
        try {
          const value: unknown = JSON.parse(line);
          return isRecord(value) ? [value] : [];
        } catch {
          return [];
        }
      });
  } finally {
    closeSync(file);
  }
}

const same = (info: BigIntStats, record: FolderRecord) =>
  String(info.dev) === record.device &&
  String(info.ino) === record.inode &&
  String(info.birthtimeNs) === record.born;

/** The running programs with their arguments; without the list, nothing may be removed. */
function runningPrograms(): string {
  // from the Mac itself, never one a test put first in the path
  return execFileSync('/bin/ps', ['-axww', '-o', 'command='], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
}

/** A folder made without access, as some tests do, is opened to its owner, never followed. */
async function children(folder: string) {
  try {
    return await readdir(folder, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EACCES') throw error;
    await chmod(folder, 0o700);
    return readdir(folder, { withFileTypes: true });
  }
}

/** Looks at everything inside before anything goes: another disk mounted in it keeps it whole. */
async function checkOneDisk(folder: string, device: bigint): Promise<void> {
  for (const item of await children(folder)) {
    if (!item.isDirectory()) continue;
    const inside = path.join(folder, item.name);
    const info = await lstat(inside, { bigint: true });
    if (info.isSymbolicLink() || !info.isDirectory()) continue;
    if (info.dev !== device) throw new Error('another disk is mounted at ' + inside);
    await checkOneDisk(inside, device);
  }
}

/** File by file: a link goes, never what it points to, and only an empty folder can go. */
async function removeInside(folder: string, expected: BigIntStats): Promise<void> {
  const info = await lstat(folder, { bigint: true });
  if (!info.isDirectory() || info.dev !== expected.dev || info.ino !== expected.ino)
    throw new Error('changed while it was being removed: ' + folder);
  for (const item of await children(folder)) {
    const inside = path.join(folder, item.name);
    const entry = await lstat(inside, { bigint: true });
    if (!entry.isDirectory()) {
      await unlink(inside);
      continue;
    }
    if (entry.dev !== expected.dev) throw new Error('another disk is mounted at ' + inside);
    await removeInside(inside, entry);
  }
  await rmdir(folder);
}

async function removeRecorded(wanted: readonly FolderRecord[]): Promise<Cleanup> {
  const result: Cleanup = { removed: [], kept: [] };
  if (!wanted.length) return result;
  // an app that has just quit may take a moment to end its helpers
  const names = wanted
    .map((record) => path.basename(record.path))
    .filter((name) => madeName.test(name));
  const inUse = (programs: string) => names.some((name) => programs.includes(name));
  let programs = runningPrograms();
  for (let tries = 0; tries < 10 && inUse(programs); tries++) {
    await delay(500);
    programs = runningPrograms();
  }
  for (const record of wanted) {
    try {
      const info = await lstat(record.path, { bigint: true });
      const reason =
        unsuitable(record.path, info) ??
        (same(info, record) ? undefined : 'not the folder the run made');
      if (reason) throw new Error(reason);
      // by name, which is unique: a program may know the folder through /tmp or /var
      if (programs.includes(path.basename(record.path)))
        throw new Error('a running program uses it');
      await checkOneDisk(record.path, info.dev);
      await removeInside(record.path, info);
      result.removed.push(record.path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      result.kept.push({ path: record.path, reason: (error as Error).message });
    }
  }
  return result;
}

/** What failed runs left at least `keptDays` ago. */
export function removeExpired(now = Date.now()): Promise<Cleanup> {
  return removeRecorded(records().filter((record) => now - record.made > keptDays * day));
}

/** Ends a run: its folders go when it passed. Cleaning up never fails a run. */
export async function finishTestRun(run: string, passed: boolean): Promise<void> {
  delete process.env.VIEWER_TEST_RUN;
  if (process.env.VIEWER_TEST_KEEP === '1') return;
  try {
    const own = records().filter((record) => record.run === run);
    const result = passed ? await removeRecorded(own) : { removed: [], kept: [] };
    const expired = await removeExpired();
    if (!passed && own.length)
      console.log(
        `Kept for a look, for ${keptDays} days:\n` + own.map((item) => '  ' + item.path).join('\n'),
      );
    const removed = result.removed.length + expired.removed.length;
    if (removed) console.log(`Removed ${removed} temporary test folder${removed > 1 ? 's' : ''}.`);
    for (const item of [...result.kept, ...expired.kept])
      console.warn(`Left ${item.path}: ${item.reason}.`);
  } catch (error) {
    console.warn('Could not clean up the test folders: ' + (error as Error).message);
  }
}
