/** What an item of a measured folder takes on disk, and why it may be more than is said. */
export interface DiskUsageItem {
  name: string;
  bytes: number;
  /** Not measured: its contents are only in iCloud, or it is another disk. */
  state?: 'not-downloaded' | 'other-disk';
}

/** What a folder takes on disk: as last measured, and while it is measured, so far. */
export interface DiskUsage {
  folder: string;
  /** Being measured now. */
  running: boolean;
  /** The numbers are of a measurement still running or stopped before its end. */
  partial: boolean;
  /** When it was measured; without it nothing is known yet. */
  measuredAt?: number;
  bytes: number;
  files: number;
  /** Folders and files that could not be read. */
  unread: number;
  /** Items whose contents are only in iCloud, which measuring does not download. */
  notDownloaded: number;
  /** Other disks inside, left out. */
  otherDisks: number;
  items: DiskUsageItem[];
  /** Why the folder itself could not be measured. */
  error?: string;
}

/**
 * `read` gives what is known; `measure` measures a folder nothing is known of; `again` measures it
 * whatever is known; `stop` ends a measurement and keeps what it found.
 */
export const diskUsageActions = ['read', 'measure', 'again', 'stop'] as const;
export type DiskUsageAction = (typeof diskUsageActions)[number];
