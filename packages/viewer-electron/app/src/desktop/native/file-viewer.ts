import type { FileViewerStatus } from '@/domain/files/file-viewer';

export const viewerBundleID = 'com.plurid.viewer';

/** Apps that ask for a file to be opened, never for its place to be shown. */
const openers = [
  '/System/Library/CoreServices/Finder.app/',
  '/System/Library/CoreServices/Dock.app/',
];
/** Viewer's own actions in the Shortcuts app say Open, and mean it. */
const ownExtension = '/Contents/Extensions/ViewerActions.appex/';

export interface FileViewerPort {
  /** The bundle ID that has Finder's place in Show in Finder, or null. */
  current(): string | null;
  change(bundleID: string | null): boolean;
}

/** A stand-in for hidden test runs, which must never change the Mac they run on. */
export function memoryFileViewer(): FileViewerPort {
  let chosen: string | null = null;
  return {
    current: () => chosen,
    change: (bundleID) => {
      chosen = bundleID;
      return true;
    },
  };
}

/**
 * Whether another app's Show in Finder comes to Viewer. macOS has no setting of its own for this:
 * it is the `NSFileViewer` default, which other file managers use too. While Viewer is missing,
 * macOS goes back to Finder by itself.
 */
export class FileViewer {
  constructor(private port: FileViewerPort | undefined) {}

  status(): FileViewerStatus {
    if (!this.port) return { available: false, active: false };
    const current = this.port.current();
    const active = current === viewerBundleID;
    const finder = !current || current.toLowerCase() === 'com.apple.finder';
    return { available: true, active, ...(active || finder ? {} : { other: current }) };
  }

  set(active: boolean): FileViewerStatus {
    if (!this.port) throw new Error('This build of Viewer can’t take over Show in Finder.');
    const before = this.status();
    // off gives back only what is Viewer's: another app chosen since keeps the job
    if (before.active !== active && !this.port.change(active ? viewerBundleID : null))
      throw new Error('macOS did not save the choice. Try again.');
    const after = this.status();
    if (after.active !== active) throw new Error('macOS did not save the choice. Try again.');
    return after;
  }

  /**
   * Whether files sent by `sender` are to be shown in their folder. macOS sends the same request for
   * Show in Finder and for opening a file, so the app that sent it decides; one that has already
   * quit, as the `open` command has, was opening.
   */
  shows(sender: string | null | undefined): boolean {
    if (!sender || openers.some((app) => sender.startsWith(app)) || sender.includes(ownExtension))
      return false;
    return this.status().active;
  }
}
