import { opendir } from 'node:fs/promises';
import path from 'node:path';
import type { DiskUsage, DiskUsageItem } from '@/domain/files/disk-usage';
import { errorMessage } from '@/domain/errors';
import { macFiles } from '@/desktop/native/macos-files';
import type { MacFiles } from '@/desktop/native/macos-files';
import { containsPath } from './containment';
import { absolute } from './filesystem';
import { lstat } from './stats';
import { itemIdentity } from '@/domain/files/item-identity';

/** 0: a folder to go into. 1: its contents are only in iCloud. 2: another disk. */
type FolderState = 0 | 1 | 2;

/** One folder's own items, as the native helper reads them. */
export interface FolderUsage {
  device: string;
  /** What its files take, without those that have several names. */
  bytes: number;
  files: number;
  unread: number;
  notDownloaded: number;
  folders: [name: string, state: FolderState][];
  /** Files with several names (hard links), which count once in a measurement. */
  links: [inode: string, bytes: number][];
  /** Its files, when asked for. */
  items: [name: string, bytes: number][];
}
export type FolderUsageReader = (folder: string, detailed: boolean) => Promise<FolderUsage>;

/** The disk an item is on and its number there. */
const numbers = (info: Awaited<ReturnType<typeof lstat>>) =>
  itemIdentity(info).split(':') as [device: string, inode: string];

/** The same from Node, for a volume the helper cannot read in bulk and for other systems. */
export async function readFolderUsage(folder: string, detailed: boolean): Promise<FolderUsage> {
  const usage: FolderUsage = {
    device: numbers(await lstat(folder))[0],
    bytes: 0,
    files: 0,
    unread: 0,
    notDownloaded: 0,
    folders: [],
    links: [],
    items: [],
  };
  const inspect = async (name: string) => {
    try {
      const info = await lstat(path.join(folder, name));
      if (info.isDirectory()) {
        usage.folders.push([name, 0]);
        return;
      }
      const bytes = info.blocks * 512;
      usage.files++;
      if (info.nlink > 1) usage.links.push([numbers(info)[1], bytes]);
      else usage.bytes += bytes;
      if (detailed) usage.items.push([name, bytes]);
    } catch {
      usage.unread++;
    }
  };
  let batch: Promise<void>[] = [];
  for await (const item of await opendir(folder)) {
    batch.push(inspect(item.name));
    if (batch.length < 32) continue;
    await Promise.all(batch);
    batch = [];
  }
  await Promise.all(batch);
  return usage;
}

/** The native helper, unless this copy of Viewer was built without it. */
function helper(): Pick<MacFiles, 'folderUsage'> | undefined {
  try {
    return process.platform === 'darwin' ? macFiles() : undefined;
  } catch {
    return undefined;
  }
}

/** The helper's bulk read, or Node's where the helper or the volume has none. */
export const folderUsageReader: FolderUsageReader = async (folder, detailed) => {
  const native = helper();
  if (!native?.folderUsage) return readFolderUsage(folder, detailed);
  try {
    return await native.folderUsage(folder, detailed);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== 'ENOTSUP' && code !== 'EINVAL') throw error;
    return readFolderUsage(folder, detailed);
  }
};

/** A folder's totals, with everything under it. */
interface Totals {
  bytes: number;
  files: number;
  unread: number;
  notDownloaded: number;
  otherDisks: number;
}
interface Branch extends Totals {
  parent?: Branch;
  state: FolderState;
  /** When it was measured, on the folder a measurement began at: the nearest one above counts. */
  measuredAt?: number;
  children?: Map<string, Branch>;
}
const totals = ['bytes', 'files', 'unread', 'notDownloaded', 'otherDisks'] as const;
const branch = (parent?: Branch, state: FolderState = 0): Branch => ({
  parent,
  state,
  bytes: 0,
  files: 0,
  unread: 0,
  notDownloaded: 0,
  otherDisks: 0,
});
/** Adds to a folder and every folder above it, so each is right at any moment. */
function add(target: Branch | undefined, more: Totals, sign = 1): void {
  for (let at = target; at; at = at.parent) for (const key of totals) at[key] += sign * more[key];
}

interface Scan {
  folder: string;
  top: Branch;
  status: 'running' | 'completed' | 'stopped';
  abort: AbortController;
  /** When a view last asked, in `now` time. */
  read: number;
}

/** A measurement no view has asked about for this long ends; a hidden window asks once a minute. */
const unwatchedAfter = 90_000;
/** What was measured is forgotten after this long without a view. */
const forgottenAfter = 15 * 60_000;
const atOnce = 8;
const runningScans = 3;
const keptScans = 6;

/**
 * What folders take on disk, for the Sizes view. One measurement answers for every folder under
 * the one it began at, so going down needs no other. It reads folders and changes nothing: it
 * opens no file, follows no link, enters no other disk and downloads nothing from iCloud.
 */
export class DiskUsages {
  private scans: Scan[] = [];
  private closed = false;
  constructor(
    private readFolder: FolderUsageReader = folderUsageReader,
    private now: () => number = () => Date.now(),
  ) {}

  async read(input: string): Promise<DiskUsage> {
    const folder = absolute(input);
    this.forget();
    const running = this.covering(folder, 'running');
    const known = this.covering(folder, 'completed') ?? this.covering(folder, 'stopped');
    for (const scan of [running, known]) if (scan) scan.read = this.now();
    // while it is measured again, the view goes on showing what was known; a folder made since
    // then shows what is measured now
    const shown = known && this.find(known, folder) ? known : running;
    const found = shown && this.find(shown, folder);
    if (!shown || !found)
      return {
        folder,
        running: !!running,
        partial: !!running,
        ...this.sums(branch()),
        items: [],
      };
    const items: DiskUsageItem[] = [];
    for (const [name, child] of found.children ?? [])
      items.push({
        name,
        bytes: child.bytes,
        ...(child.state === 1 ? { state: 'not-downloaded' as const } : {}),
        ...(child.state === 2 ? { state: 'other-disk' as const } : {}),
      });
    const own = await this.readFolder(folder, true).catch(() => undefined);
    for (const [name, bytes] of own?.items ?? []) items.push({ name, bytes });
    return {
      folder,
      running: !!running,
      partial: shown.status !== 'completed',
      measuredAt: this.measuredAt(found),
      ...this.sums(found),
      items,
    };
  }

  async measure(input: string, again = false): Promise<DiskUsage> {
    const folder = absolute(input);
    if (this.closed) throw new Error('Viewer is closing.');
    const running = this.covering(folder, 'running');
    const known = this.covering(folder, 'completed');
    if (running || (!again && known && this.find(known, folder))) return this.read(folder);
    let first: FolderUsage;
    try {
      first = await this.readFolder(folder, false);
    } catch (error) {
      return { ...(await this.read(folder)), error: errorMessage(error) };
    }
    // asked twice while the folder was opened
    if (!this.closed && !this.covering(folder, 'running')) this.start(folder, first);
    return this.read(folder);
  }

  stop(input: string): Promise<DiskUsage> {
    const folder = absolute(input);
    this.covering(folder, 'running')?.abort.abort();
    return this.read(folder);
  }

  close(): void {
    this.closed = true;
    for (const scan of this.scans) scan.abort.abort();
    this.scans = [];
  }

  private start(folder: string, first: FolderUsage): void {
    const scan: Scan = {
      folder,
      // from its start: what changes while it runs may have been counted before
      top: { ...branch(), measuredAt: this.now() },
      status: 'running',
      abort: new AbortController(),
      read: this.now(),
    };
    // a plane each; past that the one asked for first gives way
    const others = this.scans.filter((other) => other.status === 'running');
    for (const other of others.slice(runningScans - 1)) other.abort.abort();
    this.scans.unshift(scan);
    void this.walk(scan, first).then(() => this.settle(scan));
  }

  private async walk(scan: Scan, first: FolderUsage): Promise<void> {
    const { signal } = scan.abort;
    const devices = new Set([first.device]);
    // a Mac's own disk is two volumes that show as one: the system's and the one with everything else
    if (scan.folder === '/')
      await this.readFolder('/System/Volumes/Data', false).then(
        ({ device }) => devices.add(device),
        () => {},
      );
    const links = new Set<string>();
    const pending: { path: string; at: Branch; usage?: FolderUsage }[] = [
      { path: scan.folder, at: scan.top, usage: first },
    ];
    const visit = async (next: (typeof pending)[number]) => {
      let usage: FolderUsage;
      try {
        usage = next.usage ?? (await this.readFolder(next.path, false));
      } catch (error) {
        // gone since its folder was read: nothing is there to count
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
          add(next.at, { ...branch(), unread: 1 });
        return;
      }
      if (signal.aborted) return;
      if (!devices.has(usage.device)) {
        next.at.state = 2;
        add(next.at, { ...branch(), otherDisks: 1 });
        return;
      }
      let { bytes } = usage;
      for (const [inode, size] of usage.links) {
        const key = usage.device + ':' + inode;
        if (links.has(key)) continue;
        links.add(key);
        bytes += size;
      }
      let { notDownloaded } = usage;
      let otherDisks = 0;
      if (usage.folders.length) next.at.children = new Map();
      for (const [name, state] of usage.folders) {
        const child = branch(next.at, state);
        next.at.children!.set(name, child);
        if (state === 1) child.notDownloaded = 1;
        else if (state === 2) child.otherDisks = 1;
        else pending.push({ path: path.join(next.path, name), at: child });
        notDownloaded += child.notDownloaded;
        otherDisks += child.otherDisks;
      }
      add(next.at, {
        bytes,
        files: usage.files,
        unread: usage.unread,
        notDownloaded,
        otherDisks,
      });
    };
    const active = new Set<Promise<void>>();
    while ((pending.length || active.size) && !signal.aborted) {
      if (this.now() - scan.read > unwatchedAfter) {
        scan.abort.abort();
        break;
      }
      while (pending.length && active.size < atOnce) {
        const work: Promise<void> = visit(pending.pop()!).finally(() => active.delete(work));
        active.add(work);
      }
      await Promise.race(active);
    }
    await Promise.all(active);
  }

  /** Keeps what a measurement found, in the place of what was known before. */
  private settle(scan: Scan): void {
    if (this.closed) return;
    scan.status = scan.abort.signal.aborted ? 'stopped' : 'completed';
    const wider = this.scans.filter(
      (other) =>
        other !== scan && other.status === 'completed' && containsPath(other.folder, scan.folder),
    );
    // stopped partway, it says less than what is already known
    if (scan.status === 'stopped') {
      this.scans = this.scans.filter((other) =>
        other === scan
          ? !wider.length
          : other.status !== 'stopped' || !containsPath(scan.folder, other.folder),
      );
      return this.limit();
    }
    let kept = false;
    for (const other of wider) {
      if (other.folder === scan.folder) continue;
      const above = this.find(other, path.dirname(scan.folder));
      if (!above || kept) continue;
      const name = path.basename(scan.folder);
      const before = above.children?.get(name);
      if (before) add(above, before, -1);
      add(above, scan.top);
      (above.children ??= new Map()).set(name, scan.top);
      scan.top.parent = above;
      kept = true;
    }
    this.scans = this.scans.filter((other) =>
      other === scan
        ? !kept
        : other.status === 'running' || !containsPath(scan.folder, other.folder),
    );
    this.limit();
  }

  /** Forgets the oldest of what was measured. */
  private limit(): void {
    const ended = this.scans.filter((scan) => scan.status !== 'running');
    const dropped = new Set(ended.slice(keptScans));
    if (dropped.size) this.scans = this.scans.filter((scan) => !dropped.has(scan));
  }

  private measuredAt(from: Branch): number | undefined {
    for (let at: Branch | undefined = from; at; at = at.parent)
      if (at.measuredAt !== undefined) return at.measuredAt;
    return undefined;
  }

  private sums(from: Totals): Totals {
    const { bytes, files, unread, notDownloaded, otherDisks } = from;
    return { bytes, files, unread, notDownloaded, otherDisks };
  }

  private covering(folder: string, status: Scan['status']): Scan | undefined {
    return this.scans.find((scan) => scan.status === status && containsPath(scan.folder, folder));
  }

  private find(scan: Scan, folder: string): Branch | undefined {
    let at: Branch | undefined = scan.top;
    for (const name of path.relative(scan.folder, folder).split(path.sep))
      if (name) at = at?.children?.get(name);
    return at;
  }

  private forget(): void {
    this.scans = this.scans.filter(
      (scan) => scan.status === 'running' || this.now() - scan.read < forgottenAfter,
    );
  }
}
