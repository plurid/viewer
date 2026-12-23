import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { watchDirectory, type DirectoryWatch } from '@/desktop/files/directory-watch';
import { absolute } from '@/desktop/files/filesystem';
import { containsPath } from '@/desktop/files/containment';
import { lstat, type FileStats } from '@/desktop/files/stats';
import { itemIdentity } from '@/domain/files/item-identity';
import {
  comparisonSides,
  SourceCondition,
  type ComparisonSide,
  type ComparisonSourcesReport,
} from '@/domain/comparison/sources';

/** How long changes are gathered before the window is told, so a burst is told once. */
const gatherTime = 400;
const watchesPerWindow = 4;

/** How long an event can still be about something done before the watch began. */
const lateEventTime = 5000;
/** How long a revoked folder's real path is waited for: a disk that no longer answers must not
 * hold up its own eject. */
const resolveTime = 500;

interface WatchedLocation {
  /** The path the window gave, and where it leads once links are followed. */
  asked: string;
  root: string;
  directory: boolean;
  identity: string;
  changed: boolean;
  followed: boolean;
  watchers: DirectoryWatch[];
}
interface LocationsWatch {
  id: string;
  /** When the watch was complete. The comparison starts after it, so it reads all that came
   * before; until then no event is news. */
  started: number;
  locations: Record<ComparisonSide, WatchedLocation>;
  /** What the window knows: at first, that both sides are as it compares them. */
  reported: Record<ComparisonSide, SourceCondition>;
  timer?: ReturnType<typeof setTimeout>;
  closed: boolean;
}

const present = (file: string): Promise<FileStats | undefined> =>
  lstat(file).catch(() => undefined);

/**
 * Says when files change in the two locations a window compares. Nothing is read or compared
 * again: the window tells the person, who decides. A folder is watched with everything inside it.
 */
export class ComparisonSourceWatches {
  private readonly windows = new Map<number, Map<string, LocationsWatch>>();

  constructor(
    private readonly access: (files: readonly string[]) => Promise<void>,
    private readonly report: (report: ComparisonSourcesReport) => void,
  ) {}

  async watch(owner: number, id: string, left: string, right: string): Promise<void> {
    const watches = this.windows.get(owner) ?? new Map<string, LocationsWatch>();
    if (watches.has(id)) throw new Error('This comparison is already watched.');
    if (watches.size >= watchesPerWindow)
      throw new Error('Close another comparison before you start this one.');
    const watch: LocationsWatch = {
      id,
      started: Infinity,
      locations: { left: unread(absolute(left)), right: unread(absolute(right)) },
      reported: { left: SourceCondition.Current, right: SourceCondition.Current },
      closed: false,
    };
    // Registered before any await, so a release that arrives early is not lost.
    watches.set(id, watch);
    this.windows.set(owner, watches);
    try {
      await this.access([watch.locations.left.root, watch.locations.right.root]);
      for (const side of comparisonSides) await this.start(watch, watch.locations[side]);
      // the clock counts whole milliseconds, and files carry fractions of one
      watch.started = Date.now() + 1;
    } catch (error) {
      this.release(owner, id);
      throw error;
    }
  }

  release(owner: number, id: string): void {
    const watches = this.windows.get(owner);
    const watch = watches?.get(id);
    if (!watches || !watch) return;
    watches.delete(id);
    if (!watches.size) this.windows.delete(owner);
    watch.closed = true;
    clearTimeout(watch.timer);
    for (const side of comparisonSides) void stopFollowing(watch.locations[side]);
  }

  stopOwner(owner: number): void {
    for (const id of [...(this.windows.get(owner)?.keys() ?? [])]) this.release(owner, id);
  }

  /**
   * Lets go of every location in `root`, whose access ends or whose disk is being ejected, and
   * tells the windows that compare them. The other side of a comparison is followed on.
   */
  async revoke(root: string): Promise<void> {
    // the path as it was given first: that needs no answer from the disk
    const stopped = this.stopInside(root);
    const actual = await Promise.race([realpath(root).catch(() => root), pause(resolveTime, root)]);
    await Promise.all([...stopped, ...this.stopInside(actual)]);
  }

  private stopInside(root: string): Promise<void>[] {
    const stopped: Promise<void>[] = [];
    for (const watches of this.windows.values())
      for (const watch of watches.values())
        for (const side of comparisonSides) {
          const location = watch.locations[side];
          if (!location.followed) continue;
          if (!isInside(root, location.asked) && !isInside(root, location.root)) continue;
          stopped.push(stopFollowing(location));
          this.gather(watch);
        }
    return stopped;
  }

  close(): void {
    for (const owner of [...this.windows.keys()]) this.stopOwner(owner);
  }

  private async start(watch: LocationsWatch, location: WatchedLocation): Promise<void> {
    // where the comparison reads: through a link, the folder it leads to
    location.root = await realpath(location.asked);
    await this.access([location.root]);
    const info = await lstat(location.root);
    if (watch.closed || !location.followed) return;
    location.directory = info.isDirectory();
    location.identity = itemIdentity(info);
    if (location.directory)
      location.watchers.push(
        watchDirectory(location.root, {
          recursive: true,
          // Finder writes these as a folder is looked at
          ignored: (file) => path.basename(file) === '.DS_Store',
          changed: (file) => void this.noteChange(watch, location, file),
          failed: () => this.watchFailed(watch, location),
        }),
      );
    // A folder's own watch does not tell that the folder itself was moved; its parent's does.
    const parent = path.dirname(location.root);
    if (parent === location.root) return;
    location.watchers.push(
      watchDirectory(parent, {
        changed: (file) => {
          if (file !== location.root) return;
          if (location.directory) this.gather(watch);
          else void this.noteChange(watch, location, file);
        },
        failed: () => {
          if (!location.directory) this.watchFailed(watch, location);
        },
      }),
    );
  }

  private watchFailed(watch: LocationsWatch, location: WatchedLocation): void {
    void stopFollowing(location);
    this.gather(watch);
  }

  private async noteChange(
    watch: LocationsWatch,
    location: WatchedLocation,
    file: string,
  ): Promise<void> {
    if (!location.followed) return;
    // The system names the watched folder itself by its last part, as if it were an item inside.
    // Such an event is about the folder: whether it is still there, not what it holds.
    const aboutFolder =
      location.directory && file === path.join(location.root, path.basename(location.root));
    if (!location.changed && !(aboutFolder && !(await present(file)))) {
      if (await this.isLateEvent(watch, location, file)) return;
      location.changed = true;
    }
    this.gather(watch);
  }

  /**
   * The system can deliver a change made just before the watch began. The comparison read that one,
   * so it is no news. An item that is gone has no date; its folder's tells when it was removed.
   * Later events are taken as they come: a server's clock can differ from this Mac's.
   */
  private async isLateEvent(
    watch: LocationsWatch,
    location: WatchedLocation,
    file: string,
  ): Promise<boolean> {
    if (Date.now() - watch.started > lateEventTime) return false;
    let item = file;
    let info = await present(item);
    while (!info && item !== location.root && item !== path.dirname(item)) {
      item = path.dirname(item);
      info = await present(item);
    }
    return !!info && info.ctimeMs < watch.started;
  }

  private gather(watch: LocationsWatch): void {
    if (watch.closed || watch.timer) return;
    watch.timer = setTimeout(() => {
      watch.timer = undefined;
      void this.tell(watch);
    }, gatherTime);
  }

  private async tell(watch: LocationsWatch): Promise<void> {
    const [left, right] = await Promise.all([
      condition(watch.locations.left),
      condition(watch.locations.right),
    ]);
    if (watch.closed) return;
    if (left === watch.reported.left && right === watch.reported.right) return;
    watch.reported = { left, right };
    this.report({ id: watch.id, sides: { left, right } });
  }
}

const pause = <T>(time: number, value: T): Promise<T> =>
  new Promise((resolve) => setTimeout(resolve, time, value));

/** Stopping a watch is always safe, so other case and Unicode spellings of a path match too. */
const spelling = (file: string) => file.normalize('NFC').toLocaleLowerCase('en-US');
const isInside = (root: string, file: string) => containsPath(spelling(root), spelling(file));

async function stopFollowing(location: WatchedLocation): Promise<void> {
  location.followed = false;
  await Promise.all(location.watchers.splice(0).map((watcher) => watcher.close()));
}

const unread = (asked: string): WatchedLocation => ({
  asked,
  root: asked,
  directory: false,
  identity: '',
  changed: false,
  followed: true,
  watchers: [],
});

async function condition(location: WatchedLocation): Promise<SourceCondition> {
  // not even looked at: a disk being ejected must be left alone
  if (!location.followed) return SourceCondition.Unfollowed;
  const info = await present(location.root);
  if (!location.followed) return SourceCondition.Unfollowed;
  if (!info) return SourceCondition.Missing;
  // another folder in its place; a saved file is often a new one, which is a change as well
  if (itemIdentity(info) !== location.identity) location.changed = true;
  return location.changed ? SourceCondition.Changed : SourceCondition.Current;
}
