import type { SourceVersion } from '@/domain/files/inspection';
import { sameSourceVersion, sourceVersion } from '@/domain/files/inspection';
import { SourceCondition } from '@/domain/comparison/sources';
import { parentPath } from '@/domain/workspaces/planes';
import { report } from '@/renderer/state/store';

/** A file is read once it stays as it is for this long: until then it may be half written, or
 * between the two steps of a save that replaces it. */
export const settleTime = 400;

/** A comparison of files ends when it can no longer follow them, so a file is never that. */
export type FileCondition = Exclude<SourceCondition, SourceCondition.Unfollowed>;

/** A file as it is on disk, once it stopped changing; no version while nothing is there. */
export interface WatchedFile {
  path: string;
  condition: FileCondition;
  version?: SourceVersion;
}

export const fileVersion = (path: string): Promise<SourceVersion | undefined> =>
  window.viewer.stat(path).then(sourceVersion, () => undefined);

const sameVersion = (a: SourceVersion | undefined, b: SourceVersion | undefined): boolean =>
  a && b ? sameSourceVersion(a, b) : a === b;

const delay = (time: number) => new Promise((resolve) => setTimeout(resolve, time));

/** One folder's events, for as long as the window follows it. */
class FolderSubscription {
  private readonly id = crypto.randomUUID();
  private acknowledged = false;
  private ended = false;
  private failed = false;

  constructor(readonly folder: string) {
    this.subscribe();
  }

  private subscribe(): void {
    void window.viewer
      .watch(this.folder, this.id)
      .then(() => {
        this.acknowledged = true;
        if (this.ended) this.unsubscribe();
      })
      .catch((error: unknown) => {
        this.failed = true;
        report(error);
      });
  }

  private unsubscribe(): void {
    void window.viewer.unwatch(this.id).catch(report);
  }

  fail(): void {
    this.failed = true;
  }

  /** Follows the folder again after its watch failed, such as when its disk was ejected. */
  renew(): void {
    if (!this.failed || this.ended) return;
    this.failed = false;
    this.subscribe();
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    // a watch still being set up is ended by its acknowledgement
    if (this.acknowledged) this.unsubscribe();
  }
}

/**
 * Follows the files a comparison shows, through the folder watches every plane shares. It looks at
 * a file only after an event in its folder, or when the person returns to the window.
 */
export class FileWatch {
  private readonly folders: FolderSubscription[];
  private readonly shown = new Map<string, SourceVersion | undefined>();
  private readonly checks = new Map<string, { again: boolean }>();
  private readonly stopEvents: () => void;
  private ended = false;

  constructor(
    private readonly paths: readonly string[],
    /** Told each time a file is found other than it is shown, and once it is as shown again. */
    private readonly found: (file: WatchedFile) => void,
  ) {
    this.folders = [...new Set(paths.map(parentPath))].map(
      (folder) => new FolderSubscription(folder),
    );
    this.stopEvents = window.viewer.onEvent((event) => {
      if (event.type !== 'folder-changed' && event.type !== 'watch-error') return;
      const folder = this.folders.find((item) => item.folder === event.path);
      if (!folder) return;
      if (event.type === 'watch-error') folder.fail();
      this.checkFolder(folder.folder);
    });
    window.addEventListener('focus', this.checkAll);
  }

  /** The version of a file the comparison shows from now on. */
  show(path: string, version: SourceVersion | undefined): void {
    this.shown.set(path, version);
  }

  /** The file as it is once it stops changing. One still as shown is answered at once. */
  async settled(path: string): Promise<WatchedFile> {
    const shown = this.shown.get(path);
    let version = await fileVersion(path);
    while (!this.ended && !(version && sameVersion(version, shown))) {
      await delay(settleTime);
      const next = await fileVersion(path);
      if (sameVersion(next, version)) break;
      version = next;
    }
    if (!version) return { path, condition: SourceCondition.Missing };
    const condition = sameVersion(version, this.shown.get(path))
      ? SourceCondition.Current
      : SourceCondition.Changed;
    return { path, condition, version };
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    this.stopEvents();
    window.removeEventListener('focus', this.checkAll);
    for (const folder of this.folders) folder.end();
  }

  private readonly checkAll = (): void => {
    for (const folder of this.folders) {
      folder.renew();
      this.checkFolder(folder.folder);
    }
  };

  private checkFolder(folder: string): void {
    for (const path of this.paths) if (parentPath(path) === folder) void this.look(path);
  }

  /** Tells how a file is. One look at a time; events meanwhile ask for one more. */
  async look(path: string): Promise<void> {
    // nothing is shown yet: the comparison is still reading it for the first time
    if (!this.shown.has(path)) return;
    const running = this.checks.get(path);
    if (running) {
      running.again = true;
      return;
    }
    const check = { again: true };
    this.checks.set(path, check);
    while (check.again && !this.ended) {
      check.again = false;
      const file = await this.settled(path);
      if (!this.ended) this.found(file);
    }
    this.checks.delete(path);
  }
}
