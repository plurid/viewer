import { fileStats } from '@/desktop/files/stats';
import { itemIdentity } from '@/domain/files/item-identity';
import { recordFolder, startTestRun } from './test-cleanup';
/**
 * Temporary test and tool folders follow AGENTS.md. Nothing here deletes: `trashTemporary` moves
 * a folder this process created to the user Trash after identity and location checks; any doubt
 * keeps the folder and reports it. Folders are kept by default, each listed in `keptManifest` on
 * creation, so even a failed run leaves an inventory for the owner. A test run's folders are also
 * recorded for `test-cleanup.ts`, which removes them once the run is over.
 *
 * A test run makes its folders inside one run folder (`VIEWER_TEST_RUN_ROOT`, made by
 * tests/support/run-root.ts): a kept run is one path to review, not hundreds.
 */
import { execFile } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  lstatSync as nodeLstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Synchronous node:fs keeps these checks independent of tests that mock node:fs/promises.
export const keptManifest = path.join(os.tmpdir(), 'viewer-kept-test-folders.log');
const lstatSync = (file: string) => fileStats(nodeLstatSync(file, { bigint: true }));
const owned = new Map<string, string>();
const retainedNative = new Map<string, string>();
const preserve = () =>
  process.env.VIEWER_TEST_PRESERVE !== '0' || process.env.VIEWER_TEST_NO_REMOVAL === '1';
/** This run's folder: one directly inside a system temporary folder, named as a run. */
function runRoot(): string | undefined {
  const root = process.env.VIEWER_TEST_RUN_ROOT;
  if (!root) return undefined;
  try {
    const actual = realpathSync.native(root);
    return path.basename(actual).startsWith('viewer-run-') &&
      systemParents().includes(path.dirname(actual))
      ? actual
      : undefined;
  } catch {
    return undefined;
  }
}
/** Inside this run's folder, which is listed once for the whole run. */
const inRun = (file: string) => {
  const root = runRoot();
  return !!root && canonical(file).startsWith(root + path.sep);
};

/** Resolve the parent only, so a symbolic link at `file` itself is never followed. */
function canonical(file: string): string {
  return path.join(realpathSync.native(path.dirname(path.resolve(file))), path.basename(file));
}
function systemParents(): string[] {
  const parents = new Set<string>();
  for (const parent of [os.tmpdir(), '/private/tmp'])
    try {
      parents.add(realpathSync.native(parent));
    } catch {
      // An unavailable parent cannot contain an owned folder.
    }
  return [...parents];
}
function temporaryParents(): string[] {
  const root = runRoot();
  return [...systemParents(), ...(root ? [root] : [])];
}
function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}
function gone(file: string): boolean {
  try {
    lstatSync(file);
    return false;
  } catch (error) {
    return missing(error);
  }
}
const testFolder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../tests');
/** Records a new folder for cleanup; a script in tests/ that started no run is a run of its own. */
function record(folder: string): boolean {
  const script = process.argv[1];
  if (!process.env.VIEWER_TEST_RUN && script?.startsWith(testFolder + path.sep)) startTestRun();
  return recordFolder(folder);
}
function keep(file: string, reason: string, recorded = false): void {
  // a run's own folder is listed once, when the run starts
  if (reason === 'preserved fixture' && inRun(file)) return;
  if (!recorded)
    console.warn(
      `Kept ${file} (${reason}). Move it to Trash yourself when it is no longer needed.`,
    );
  try {
    appendFileSync(keptManifest, `${new Date().toISOString()}\t${file}\t${reason}\n`);
  } catch {
    // The warning above still names the kept folder.
  }
}
/** macOS ships /usr/bin/trash from version 14; Viewer also supports 13. */
const trashAvailable = () => process.platform === 'darwin' && existsSync('/usr/bin/trash');
function trashCommand(file: string): Promise<void> {
  return new Promise((resolve, reject) =>
    execFile('/usr/bin/trash', ['-s', file], (error, _stdout, stderr) =>
      error ? reject(new Error(String(stderr).trim() || error.message)) : resolve(),
    ),
  );
}

/** Create a uniquely named folder owned by this process: in this test run's folder, when
 * there is one, or in the system temporary folder. */
export async function temporaryRoot(
  prefix: string,
  parent = runRoot() ?? os.tmpdir(),
): Promise<string> {
  if (!/^viewer-[\w.-]*-$/.test(prefix))
    throw new Error('Temporary folders use a "viewer-<name>-" prefix.');
  const root = mkdtempSync(path.join(parent, prefix));
  const info = lstatSync(root);
  owned.set(canonical(root), itemIdentity(info));
  // Register retained roots immediately so early failures remain discoverable.
  const recorded = record(root);
  if (preserve()) keep(root, 'preserved fixture', recorded);
  return root;
}

/** Create `directory` exclusively, with any missing parents, and own it like a temporary
 * root, so entries inside it can be removed as scenario steps. An app container profile is
 * one such folder. Cleanup keeps it, because it lies outside the system temporary folder. */
export async function ownedDirectory(directory: string): Promise<string> {
  mkdirSync(path.dirname(directory), { recursive: true });
  mkdirSync(directory);
  const info = lstatSync(directory);
  owned.set(canonical(directory), itemIdentity(info));
  const recorded = record(directory);
  if (preserve()) keep(directory, 'preserved fixture', recorded);
  return directory;
}

/** Reopen a retained native fixture without granting this process any cleanup authority. */
export function adoptRetainedNativeFixture(root: string): void {
  if (!preserve()) throw new Error('Retained native fixtures require preservation.');
  const actual = canonical(root);
  const info = lstatSync(root);
  if (
    actual !== root ||
    !systemParents().includes(path.dirname(actual)) ||
    !path.basename(actual).startsWith('viewer-') ||
    info.isSymbolicLink() ||
    !info.isDirectory() ||
    info.uid !== process.getuid?.() ||
    (info.mode & 0o077) !== 0
  )
    throw new Error('Reopen only a private retained fixture directly in a temporary folder.');
  retainedNative.set(actual, itemIdentity(info));
}

/** Read-only proof that this directory belongs to a generated or explicitly retained fixture. */
export function assertOwnedFixtureDirectory(directory: string): string {
  const requested = path.resolve(directory);
  const actual = canonical(requested);
  const owner = [...owned.entries(), ...retainedNative.entries()]
    .filter(([root]) => actual === root || actual.startsWith(root + path.sep))
    .sort(([left], [right]) => right.length - left.length)[0];
  if (!owner) throw new Error(`The native profile is not inside a generated fixture: ${directory}`);
  const [root, identity] = owner;
  const current = lstatSync(root);
  if (current.isSymbolicLink() || !current.isDirectory() || itemIdentity(current) !== identity)
    throw new Error(`The generated fixture changed identity: ${root}`);
  let cursor = requested;
  while (true) {
    const info = lstatSync(cursor);
    if (info.isSymbolicLink() || !info.isDirectory())
      throw new Error(`The native fixture profile must use ordinary directories: ${cursor}`);
    if (realpathSync.native(cursor) === root) return actual;
    const parent = path.dirname(cursor);
    if (parent === cursor) throw new Error(`The native profile escaped its fixture: ${directory}`);
    cursor = parent;
  }
}

/** Move a folder created by `temporaryRoot` to the Trash. It never deletes and
 * keeps the folder when its identity, type or location is in doubt. */
export async function trashTemporary(root: string | undefined): Promise<void> {
  if (!root) return;
  let actual: string;
  try {
    actual = canonical(root);
  } catch (error) {
    if (!missing(error)) keep(root, (error as Error).message);
    return;
  }
  const identity = owned.get(actual);
  if (!identity) return keep(root, 'not created by temporaryRoot in this process');
  let info;
  try {
    info = lstatSync(actual);
  } catch (error) {
    if (missing(error)) owned.delete(actual);
    else keep(root, (error as Error).message);
    return;
  }
  if (!info.isDirectory()) return keep(root, 'no longer a directory');
  if (itemIdentity(info) !== identity) return keep(root, 'replaced after creation');
  if (
    !temporaryParents().includes(path.dirname(actual)) ||
    !path.basename(actual).startsWith('viewer-')
  )
    return keep(root, 'outside the system temporary folder');
  owned.delete(actual);
  // already listed when it was made
  if (preserve()) return;
  if (!trashAvailable()) return keep(root, 'no Trash command on this system');
  try {
    await trashCommand(actual);
  } catch (error) {
    return keep(root, 'Trash failed: ' + (error as Error).message);
  }
  if (!gone(actual)) keep(root, 'still present after Trash reported success');
}

/** Remove one entry inside an owned folder as a test scenario step. The entry
 * goes to the Trash, or with VIEWER_TEST_PRESERVE=1 or without a Trash command into a
 * separate kept folder; either way its path disappears. Failures throw, like `rm`. */
export async function trashFixtureEntry(file: string): Promise<void> {
  if (process.env.VIEWER_TEST_NO_REMOVAL === '1')
    throw Object.assign(new Error('Fixture removal is blocked for this native check: ' + file), {
      code: 'TEST_REMOVAL_BLOCKED',
    });
  const actual = canonical(file);
  lstatSync(actual);
  if (![...owned.keys()].some((root) => actual.startsWith(root + path.sep)))
    throw new Error(`Refusing to remove ${file}: it is outside this run's temporary folders.`);
  if (preserve() || !trashAvailable()) {
    const holder = await temporaryRoot('viewer-removed-');
    renameSync(actual, path.join(holder, path.basename(actual)));
    owned.delete(canonical(holder));
    keep(holder, 'holds removed fixture entry ' + file);
    return;
  }
  await trashCommand(actual);
  if (!gone(actual)) throw new Error(`${file} is still present after moving it to Trash.`);
}
