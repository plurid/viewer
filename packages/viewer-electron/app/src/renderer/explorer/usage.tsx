import { currentLanguage, tr } from '@/domain/language/text';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type { FileEntry } from '@/domain/contracts';
import type { DiskUsage, DiskUsageAction, DiskUsageItem } from '@/domain/files/disk-usage';
import { errorText } from '@/renderer/ui/error-text';
import { formatBytes } from '@/domain/files/entries';
import { pathContains } from '@/domain/files/paths';
import { plural } from '@/domain/plural';
import { IconButton } from '@/renderer/ui/primitives';

/** What changed in a folder that was shown, and when: its sizes, and those above it, are old. */
const changes = new Map<string, number>();
const listeners = new Set<() => void>();
let revision = 0;
export function noteUsageChange(path: string): void {
  changes.delete(path);
  changes.set(path, Date.now());
  if (changes.size > 500) changes.delete(changes.keys().next().value!);
  revision++;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
const changedSince = (folder: string, time: number) =>
  [...changes].some(([path, at]) => at > time && pathContains(folder, path));

const pollEvery = 400;
/** A folder of up to this many files is measured again by itself when something in it changes. */
const quickFiles = 50_000;
const measureAgainAfter = 2000;

export interface ShownUsage {
  usage: DiskUsage | undefined;
  /** Something in the folder changed after it was measured. */
  stale: boolean;
  measure(): void;
  stop(): void;
}

/**
 * What the shown folder takes on disk. `automatic` is false for a folder that is measured only
 * when the person asks: a whole disk or the home folder.
 */
export function useDiskUsage(folder: string, shown: boolean, automatic: boolean): ShownUsage {
  const [usage, setUsage] = useState<DiskUsage>();
  const [request, setRequest] = useState<{ folder: string; action: DiskUsageAction }>();
  const asked = request?.folder === folder ? request : undefined;
  useEffect(() => {
    if (!shown || !folder) return;
    let ended = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async (action: DiskUsageAction) => {
      const sent = performance.now();
      let next: DiskUsage;
      try {
        next = await window.viewer.diskUsage(action, folder);
      } catch (error) {
        const none = { bytes: 0, files: 0, unread: 0, notDownloaded: 0, otherDisks: 0, items: [] };
        next = { folder, running: false, partial: false, ...none, error: errorText(error) };
      }
      if (ended) return;
      setUsage(next);
      if (!next.running) return;
      // a large folder's answer takes a moment too: never more than a part of the time
      const wait = Math.max(pollEvery, 4 * (performance.now() - sent));
      timer = setTimeout(() => void ask('read'), wait);
    };
    void ask(asked?.action ?? (automatic ? 'measure' : 'read'));
    return () => {
      ended = true;
      clearTimeout(timer);
    };
  }, [folder, shown, automatic, asked]);
  useSyncExternalStore(subscribe, () => revision);
  const current = usage?.folder === folder ? usage : undefined;
  const stale =
    !!current?.measuredAt && !current.running && changedSince(folder, current.measuredAt);
  const measure = useCallback(() => setRequest({ folder, action: 'again' }), [folder]);
  const stop = useCallback(() => setRequest({ folder, action: 'stop' }), [folder]);
  const small = !!current && !current.partial && current.files <= quickFiles;
  useEffect(() => {
    if (!stale || !automatic || !small) return;
    const timer = setTimeout(measure, measureAgainAfter);
    return () => clearTimeout(timer);
  }, [stale, automatic, small, measure]);
  return { usage: current, stale, measure, stop };
}

const childPath = (folder: string, name: string) =>
  (folder.endsWith('/') ? folder : folder + '/') + name;

export interface UsageRows {
  entries: FileEntry[];
  items: ReadonlyMap<string, DiskUsageItem>;
  /** What the largest item takes: the full length of a bar. */
  largest: number;
}

/** The items with the largest first. `held` keeps their order while the person has one selected. */
export function useUsageRows(
  entries: FileEntry[],
  usage: DiskUsage | undefined,
  shown: boolean,
  held: boolean,
): UsageRows {
  const order = useRef<{ folder?: string; ranks: Map<string, number> }>({ ranks: new Map() });
  return useMemo(() => {
    const items = new Map<string, DiskUsageItem>();
    if (!shown || !usage) return { entries, items, largest: 0 };
    let largest = 0;
    for (const item of usage.items) items.set(childPath(usage.folder, item.name), item);
    for (const entry of entries) largest = Math.max(largest, items.get(entry.path)?.bytes ?? 0);
    const bytes = (entry: FileEntry) => {
      const item = items.get(entry.path);
      return !item || item.state ? -1 : item.bytes;
    };
    const ranks = held && order.current.folder === usage.folder ? order.current.ranks : undefined;
    const rank = (entry: FileEntry) => ranks?.get(entry.path) ?? Infinity;
    const sorted = [...entries].sort((a, b) => {
      const before = ranks ? rank(a) - rank(b) : 0;
      return before || bytes(b) - bytes(a);
    });
    order.current = {
      folder: usage.folder,
      ranks: new Map(sorted.map((entry, index) => [entry.path, index])),
    };
    return { entries: sorted, items, largest };
  }, [entries, usage, shown, held]);
}

/** What some of the items take, as far as it is known. */
export function sizeOf(
  entries: readonly FileEntry[],
  items: ReadonlyMap<string, DiskUsageItem>,
): number {
  return entries.reduce((sum, entry) => sum + (items.get(entry.path)?.bytes ?? 0), 0);
}
export const hiddenBytes = (
  entries: readonly FileEntry[],
  items: ReadonlyMap<string, DiskUsageItem>,
) =>
  sizeOf(
    entries.filter((entry) => entry.hidden),
    items,
  );

const share = (part: number, whole: number) => {
  const percent = whole ? (part / whole) * 100 : 0;
  const tiny = percent > 0 && percent < 0.1;
  const digits = percent < 10 ? 1 : 0;
  const text = (tiny ? 0.1 : percent).toLocaleString(currentLanguage(), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return `${tiny ? '<' : ''}${text}%`;
};

/** An item's bar, its size on disk and its part of the folder. */
export function UsageCell({
  item,
  largest,
  total,
  running,
}: {
  item: DiskUsageItem | undefined;
  largest: number;
  total: number;
  running: boolean;
}): ReactNode {
  const known = item && !item.state;
  return (
    <span className="usage-cell">
      {known && largest > 0 ? (
        <span className="usage-bar" aria-hidden="true">
          <i style={{ width: `${Math.max(0.5, (item.bytes / largest) * 100)}%` }} />
        </span>
      ) : (
        <span />
      )}
      {known ? (
        <>
          <span className="usage-size tabular">{formatBytes(item.bytes)}</span>
          <span className="usage-share tabular">{share(item.bytes, total)}</span>
        </>
      ) : (
        <span className="usage-reason">
          {item?.state === 'not-downloaded'
            ? tr('In iCloud only')
            : item?.state === 'other-disk'
              ? tr('Another disk')
              : running
                ? '…'
                : '--'}
        </span>
      )}
    </span>
  );
}

/** What the measurement left out, in words. */
function leftOut(usage: DiskUsage): string[] {
  const parts: string[] = [];
  if (usage.unread) parts.push(tr('{count} not readable', { count: plural(usage.unread, 'item') }));
  if (usage.notDownloaded)
    parts.push(tr('{count} only in iCloud', { count: plural(usage.notDownloaded, 'item') }));
  if (usage.otherDisks)
    parts.push(tr('{count} left out', { count: plural(usage.otherDisks, 'other disk') }));
  return parts;
}

/** The line above the items: the folder's total, how it was measured, and the way to measure it. */
export function UsageLine({
  shown: { usage, stale, measure, stop },
  automatic,
  hidden,
}: {
  shown: ShownUsage;
  automatic: boolean;
  /** What the folder's hidden items take, while they are not shown. */
  hidden: number;
}): ReactNode {
  if (!usage) return <div className="usage-line" />;
  if (usage.error)
    return (
      <div className="usage-line" role="alert">
        <span className="usage-detail">
          {tr('Can’t measure this folder: {error}', { error: usage.error })}
        </span>
        <button className="button-secondary" onClick={measure}>
          {tr('Try Again')}
        </button>
      </div>
    );
  if (!usage.measuredAt && !usage.running)
    return (
      <div className="usage-line">
        <span className="usage-detail">
          {automatic
            ? tr('Not measured')
            : tr('Measuring this much can take minutes. macOS may ask about your private folders.')}
        </span>
        <button className="button-secondary" onClick={measure}>
          {tr('Measure Sizes')}
        </button>
      </div>
    );
  const files = plural(usage.files, 'file');
  const details = [
    files,
    ...(hidden ? [tr('{formatBytes} in hidden items', { formatBytes: formatBytes(hidden) })] : []),
    ...leftOut(usage),
  ];
  const time = new Date(usage.measuredAt ?? 0).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
  const state = usage.running
    ? usage.partial
      ? tr('Measuring…')
      : tr('Measuring again…')
    : usage.partial
      ? tr('Stopped before the end')
      : stale
        ? tr('Changed since {time}', { time })
        : tr('Measured at {time}', { time });
  return (
    <div className="usage-line">
      <strong className="tabular">{formatBytes(usage.bytes)}</strong>
      <span className="usage-detail" title={details.join(' · ')}>
        {details.join(' · ')}
      </span>
      <span className="usage-state" role="status">
        {state}
      </span>
      {usage.running ? (
        <IconButton icon="stop" label={tr('Stop measuring')} onClick={stop} />
      ) : (
        <IconButton icon="refresh" label={tr('Measure again')} onClick={measure} />
      )}
    </div>
  );
}
