import { tr } from '@/domain/language/text';
import type { DesktopEvent, Resource } from '@/domain/contracts';
import type { DiffSource } from '@/domain/comparison/diff';
import { comparisonSides, SourceCondition, type ComparisonSide } from '@/domain/comparison/sources';
import { editingPlane } from '@/renderer/editing/planes';
import { report } from '@/renderer/state/store';
import { errorText } from '@/renderer/ui/error-text';
import { baseName } from '@/domain/workspaces/planes';
import { sameSourceVersion } from '@/domain/files/inspection';
import { FileWatch, fileVersion, type FileCondition, type WatchedFile } from './file-watch';

export interface ComparisonContent {
  left: Resource | null;
  right: Resource | null;
  original: string;
  text: string;
  image: boolean;
}

/** A source that is no longer what the comparison shows. */
export interface OutdatedSource {
  side: ComparisonSide;
  name: string;
  condition: Exclude<FileCondition, SourceCondition.Current>;
  /** Why its new version could not be read, when Viewer tried. */
  reason?: string;
}

/** The last time the comparison was brought up to date. */
export interface RefreshRecord {
  at: number;
  /** The sources shown in a new version; none when nothing had changed. */
  names: string[];
  /** Unsaved edits were kept over a new left file: they were made against the older one. */
  editsKept: boolean;
}

export interface ReadyComparison {
  status: 'ready';
  content: ComparisonContent;
  outdated: readonly OutdatedSource[];
  refreshed?: RefreshRecord;
  refreshing: boolean;
}
export type ComparisonState =
  { status: 'loading' } | ReadyComparison | { status: 'failed'; error: string };

/** What became of a changed file. */
enum Outcome {
  /** The comparison shows its new version. */
  Shown,
  /** The new version reads the same as what is shown. */
  Unchanged,
  /** What is shown stays: over unsaved edits, or because the new version could not be read. */
  Kept,
}

async function acquire(source: DiffSource): Promise<Resource | null> {
  if (source.kind === 'empty') return null;
  return source.kind === 'file'
    ? window.viewer.resource(source.path)
    : window.viewer.gitResource(source);
}

async function readText(resource: Resource | null): Promise<string> {
  if (!resource) return '';
  const data = await window.viewer.read(resource.id);
  if (data.binary || data.truncated)
    throw new Error(tr('Text comparisons require complete text files of at most 4 MB.'));
  return data.text;
}

/** SVG on both sides compares as source; any other pair of images compares as pictures. */
function comparesAsImages(resources: readonly (Resource | null)[]): boolean {
  const types = resources.flatMap((resource) => (resource ? [resource.entry.mime] : []));
  return (
    types.length > 0 &&
    types.every((type) => type.startsWith('image/')) &&
    !types.every((type) => type === 'image/svg+xml')
  );
}

/**
 * One comparison owns the files it reads and the watch on them; every failure lets both go.
 *
 * It follows its files. With nothing unsaved it shows a new version by itself; with unsaved edits
 * it changes nothing and names what is out of date, until the person asks for a refresh.
 */
export class ComparisonSession {
  private readonly held = new Map<string, Resource>();
  private readonly released = new Set<string>();
  private readonly files: readonly string[];
  private readonly watch: FileWatch;
  private readonly stopEvents: () => void;
  private live = true;
  private ready?: ReadyComparison;
  /** Refreshes run one after another, so an older read never replaces a newer one. */
  private work: Promise<void> = Promise.resolve();

  constructor(
    private readonly paneID: string,
    private readonly sources: Readonly<Record<ComparisonSide, DiffSource>>,
    private readonly publish: (state: ComparisonState) => void,
  ) {
    const files = Object.values(sources).flatMap((source) =>
      source.kind === 'file' ? [source.path] : [],
    );
    this.files = [...new Set(files)];
    this.watch = new FileWatch(this.files, (file) => this.fileFound(file));
    this.stopEvents = window.viewer.onEvent((event) => this.accessChanged(event));
    publish({ status: 'loading' });
    void this.open().catch((error) => this.fail(error));
  }

  /** Reads every source that changed, keeping unsaved edits, and says so when none had. */
  refresh(): Promise<void> {
    return this.enqueue(async () => {
      if (!this.ready) return;
      this.update({ refreshing: true });
      try {
        await this.refreshChanged();
      } finally {
        this.update({ refreshing: false });
      }
    });
  }

  /** Ends the comparison. Nothing is published after this. */
  end(): void {
    if (!this.live) return;
    this.live = false;
    this.stopEvents();
    this.watch.end();
    for (const resource of this.held.values()) void this.release(resource);
  }

  private async open(): Promise<void> {
    const [left, right] = await Promise.all([
      this.openSource(this.sources.left),
      this.openSource(this.sources.right),
    ]);
    if (!this.live) return;
    const image = comparesAsImages([left, right]);
    const [original, text] = image
      ? ['', '']
      : await Promise.all([readText(left), readText(right)]);
    if (!this.live) return;
    this.ready = {
      status: 'ready',
      content: { left, right, original: original!, text: text!, image },
      outdated: [],
      refreshing: false,
    };
    this.publish(this.ready);
    // an event that came while the files were read found nothing to refresh yet
    for (const file of this.files) void this.watch.look(file);
  }

  /** The version is taken before the read: a change meanwhile then shows as one. */
  private async openSource(source: DiffSource): Promise<Resource | null> {
    if (source.kind === 'file') this.watch.show(source.path, await fileVersion(source.path));
    return this.hold(source);
  }

  private async hold(source: DiffSource): Promise<Resource | null> {
    const resource = await acquire(source);
    if (resource) {
      this.held.set(resource.id, resource);
      if (!this.live) await this.release(resource);
    }
    return resource;
  }

  private async release(resource: Resource): Promise<void> {
    if (this.released.has(resource.id)) return;
    this.released.add(resource.id);
    this.held.delete(resource.id);
    await window.viewer.release(resource.id).catch(report);
  }

  private fail(error: unknown): void {
    if (!this.live) return;
    this.end();
    this.publish({ status: 'failed', error: errorText(error) });
  }

  private accessChanged(event: DesktopEvent): void {
    if (event.type !== 'file-access') return;
    if (event.resources?.some((id) => this.held.has(id)))
      this.fail(new Error(tr('File access was turned off. Allow access, then try again.')));
  }

  private update(change: Partial<Omit<ReadyComparison, 'status'>>): void {
    if (!this.live || !this.ready) return;
    this.ready = { ...this.ready, ...change };
    this.publish(this.ready);
  }

  private enqueue(work: () => Promise<void>): Promise<void> {
    const next = this.work.then(() => (this.live ? work() : undefined));
    this.work = next.catch(report);
    return this.work;
  }

  private sidesShowing(path: string): ComparisonSide[] {
    return comparisonSides.filter((side) => {
      const source = this.sources[side];
      return source.kind === 'file' && source.path === path;
    });
  }

  private editsUnsaved(): boolean {
    return !this.ready?.content.image && !!editingPlane(this.paneID)?.dirty();
  }

  /** The watch found a file other than it is shown, or as it is shown again. */
  private fileFound(file: WatchedFile): void {
    void this.enqueue(async () => {
      if (!this.ready) return;
      for (const side of this.sidesShowing(file.path)) {
        if (file.condition === SourceCondition.Changed) await this.showNewVersion(side, file);
        else this.mark(side, file.condition);
      }
    });
  }

  private async refreshChanged(): Promise<void> {
    const names = new Set<string>();
    let upToDate = true;
    for (const side of comparisonSides) {
      const source = this.sources[side];
      if (source.kind !== 'file') continue;
      const file = await this.watch.settled(source.path);
      if (!this.live) return;
      if (file.condition === SourceCondition.Changed) {
        const outcome = await this.showNewVersion(side, file, true);
        if (outcome === Outcome.Shown) names.add(baseName(source.path));
        if (outcome === Outcome.Kept) upToDate = false;
      } else {
        this.mark(side, file.condition);
        if (file.condition === SourceCondition.Missing) upToDate = false;
      }
    }
    const refreshed = this.ready?.refreshed;
    if (names.size && refreshed) this.update({ refreshed: { ...refreshed, names: [...names] } });
    // edits kept over a new left file stay named until they are saved
    else if (upToDate && !refreshed?.editsKept)
      this.update({ refreshed: { at: Date.now(), names: [], editsKept: false } });
  }

  /**
   * Shows a changed file as it is now. Unsaved edits are never replaced. The editor asks about
   * them when their own file changed; when the left file changed, only a refresh the person asks
   * for (`asked`) puts its new version beside them.
   */
  private async showNewVersion(
    side: ComparisonSide,
    file: WatchedFile,
    asked = false,
  ): Promise<Outcome> {
    if (this.editsUnsaved()) {
      if (side === 'right') {
        editingPlane(this.paneID)?.changedOnDisk?.();
        this.mark(side, SourceCondition.Current);
        return Outcome.Kept;
      }
      if (!asked) {
        this.mark(side, SourceCondition.Changed);
        return Outcome.Kept;
      }
    }
    try {
      return this.ready!.content.image
        ? await this.showNewImage(side, file)
        : await this.showNewText(side, file, asked);
    } catch (error) {
      this.mark(side, SourceCondition.Changed, errorText(error));
      return Outcome.Kept;
    }
  }

  private async showNewText(
    side: ComparisonSide,
    file: WatchedFile,
    asked: boolean,
  ): Promise<Outcome> {
    const text = await readText(this.ready!.content[side]);
    if (!(await this.stillAt(file))) return Outcome.Kept;
    const editsKept = this.editsUnsaved();
    // typed while the file was read
    if (editsKept && (side === 'right' || !asked)) return this.showNewVersion(side, file, asked);
    const content = this.ready!.content;
    if (side === 'left') {
      this.takeAsShown(side, file, { ...content, original: text });
      if (text === content.original) return Outcome.Unchanged;
      this.recordRefresh(file, editsKept);
      return Outcome.Shown;
    }
    const plane = editingPlane(this.paneID);
    const shown = plane?.editor?.text() ?? content.text;
    this.takeAsShown(side, file, { ...content, text });
    if (text === shown) {
      // most often the comparison's own save, after which no edits are older than the left file
      const refreshed = this.ready!.refreshed;
      if (refreshed?.editsKept) this.update({ refreshed: { ...refreshed, editsKept: false } });
      return Outcome.Unchanged;
    }
    this.recordRefresh(file, false);
    plane?.changedOnDisk?.();
    return Outcome.Shown;
  }

  private async showNewImage(side: ComparisonSide, file: WatchedFile): Promise<Outcome> {
    const previous = this.ready!.content[side];
    // a new grant: the picture's address and dimensions belong to one version
    const next = await this.hold(this.sources[side]);
    if (!(await this.stillAt(file))) {
      if (next) await this.release(next);
      return Outcome.Kept;
    }
    this.takeAsShown(side, file, { ...this.ready!.content, [side]: next });
    this.recordRefresh(file, false);
    if (previous) await this.release(previous);
    return Outcome.Shown;
  }

  /** Whether the file is still the version that was read; if not, the watch looks again. */
  private async stillAt(file: WatchedFile): Promise<boolean> {
    if (!this.live) return false;
    const now = await fileVersion(file.path);
    if (!this.live) return false;
    if (now && file.version && sameSourceVersion(now, file.version)) return true;
    void this.watch.look(file.path);
    return false;
  }

  private takeAsShown(side: ComparisonSide, file: WatchedFile, content: ComparisonContent): void {
    this.watch.show(file.path, file.version);
    const outdated = this.ready!.outdated.filter((source) => source.side !== side);
    this.update({ content, outdated });
  }

  private recordRefresh(file: WatchedFile, editsKept: boolean): void {
    this.update({ refreshed: { at: Date.now(), names: [baseName(file.path)], editsKept } });
  }

  private mark(side: ComparisonSide, condition: FileCondition, reason?: string): void {
    const source = this.sources[side];
    if (!this.ready || source.kind !== 'file') return;
    const others = this.ready.outdated.filter((item) => item.side !== side);
    if (condition === SourceCondition.Current) {
      if (others.length !== this.ready.outdated.length) this.update({ outdated: others });
      return;
    }
    const marked = { side, name: baseName(source.path), condition, reason };
    // left before right, as the comparison shows them
    this.update({ outdated: side === 'left' ? [marked, ...others] : [...others, marked] });
  }
}
