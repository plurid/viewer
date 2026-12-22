import { currentLanguage, tr, trMessage } from '@/domain/language/text';
import { useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { FileEntry } from '@/domain/contracts';
import { browsable, formatBytes, listDate, sortEntries } from '@/domain/files/entries';
import type { FolderSizeTask } from '@/domain/files/metadata';
import { pathContains } from '@/domain/files/paths';
import { plural } from '@/domain/plural';
import { hasRemoteLocationScheme, parseRemoteLocation } from '@/domain/remote/location';
import { parentPath } from '@/domain/workspaces/planes';
import { CommandsContext } from '@/renderer/commands/context';
import { quickPreviewSource } from '@/renderer/commands/registry';
import { AppIcon, hasBundleIcon } from '@/renderer/explorer/app-icon';
import {
  calculateSize,
  measuredSize,
  measuredTotal,
  useShownFolderSize,
} from '@/renderer/explorer/sizes';
import { listedEntries, useFolder } from '@/renderer/explorer/useFolder';
import { FileIcon } from '@/renderer/explorer/views';
import { activeWorkspace, getState, report, useViewer } from '@/renderer/state/store';
import { FileName } from '@/renderer/ui/FileName';
import { Icon } from '@/renderer/ui/Icon';
import { PathField } from '@/renderer/ui/primitives';
import './folder-card.css';

/** The items a card lists by name; the rest are counted. */
const listedItems = 100;
/** How long a folder is shown before it is read: one stepped past is not. */
const readAfter = 150;

type Listing = Pick<
  ReturnType<typeof useFolder>,
  'entries' | 'loading' | 'unavailable' | 'error' | 'truncated' | 'unreadable'
>;

/**
 * Whether a folder's size waits until the person asks for it: a whole disk, the home folder and
 * what holds it take minutes, and reading them asks macOS for the person's private folders.
 */
export function measuredOnRequest(path: string, home: string): boolean {
  if (hasRemoteLocationScheme(path)) return parseRemoteLocation(path).path === '/';
  return pathContains(path, home) || path === `${home}/Library` || parentPath(path) === '/Volumes';
}

/** A folder's measurement as its card shows it, and whether it is made without being asked for. */
interface CardSize {
  measurement: ReturnType<typeof useShownFolderSize>;
  automatic: boolean;
}

/** The calculation a card shows: the last that finished while the folder is measured again. */
function settled({ measurement, automatic }: CardSize): FolderSizeTask | undefined {
  if (!measurement) return undefined;
  const { task, stale, last } = measurement;
  if (task.status === 'completed' && !stale) return task;
  return automatic && (stale || task.status === 'running') ? last : undefined;
}

function SizeLine({ entry, size }: { entry: FileEntry; size: CardSize }): ReactNode {
  const { measurement, automatic } = size;
  const known = settled(size);
  const running = measurement?.task.status === 'running' || (!measurement && automatic);
  const waiting = automatic ? tr('Calculating…') : tr('Size not calculated');
  return (
    <div className="folder-card-size">
      <strong aria-live="polite">
        {known && (known.bytes || !known.skipped)
          ? measuredTotal(known)
          : measurement
            ? measuredSize(measurement).label
            : waiting}
      </strong>
      {!known && !running && (
        <button type="button" onClick={() => void calculateSize([entry]).catch(report)}>
          {tr('Calculate Size')}
        </button>
      )}
    </div>
  );
}

/**
 * What a folder holds, in a line: "14 items · 3 hidden · 1,204 files in all". The last is said
 * once its folders were counted too, and only where they add to the items shown.
 */
function contentsLine(
  listing: Listing | undefined,
  shown: readonly FileEntry[],
  measured: FolderSizeTask | undefined,
): string {
  if (!listing || listing.loading || listing.unavailable) return '';
  const count = shown.length ? plural(shown.length, 'item') : tr('No items');
  const hidden = listing.entries.length - shown.length;
  return [
    listing.truncated ? tr('More than {count}', { count }) : count,
    hidden ? tr('{count} hidden', { count: hidden.toLocaleString(currentLanguage()) }) : '',
    measured && measured.folders > 1
      ? tr(measured.more ? 'more than {files} in all' : '{files} in all', {
          files: plural(measured.files, 'file'),
        })
      : '',
    listing.unreadable
      ? tr('{count} Viewer can’t read', { count: plural(listing.unreadable, 'name') })
      : '',
    measured?.skipped
      ? tr('{count} not readable', { count: plural(measured.skipped, 'item') })
      : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

interface CardProps {
  entry: FileEntry;
  size: CardSize;
  showHidden: boolean;
}

function Card({ entry, size, listing, showHidden }: CardProps & { listing?: Listing }): ReactNode {
  const entries = listing?.entries;
  const shown = useMemo(
    () =>
      sortEntries(
        (entries ?? []).filter((item) => showHidden || !item.hidden),
        'name',
        false,
      ),
    [entries, showHidden],
  );
  const link = entry.kind === 'symlink';
  const problem = listing?.unavailable ? listing.error : entry.error;
  return (
    <div className="folder-card">
      <div className="folder-card-icon" aria-hidden="true">
        {hasBundleIcon(entry) ? (
          <AppIcon entry={entry} size={112} fallback={<Icon name="folder" size={96} />} />
        ) : (
          <Icon name="folder" size={96} />
        )}
      </div>
      <div className="folder-card-facts">
        {!link && <SizeLine entry={entry} size={size} />}
        <p className="folder-card-count">{contentsLine(listing, shown, settled(size))}</p>
        <dl>
          <dt>{tr('Where')}</dt>
          <dd>
            <PathField path={entry.path} />
          </dd>
          {entry.linkTarget && (
            <>
              <dt>{tr('Leads to')}</dt>
              <dd>
                <PathField path={entry.linkTarget} label={tr('Copy target path')} />
              </dd>
            </>
          )}
          {entry.modified > 0 && (
            <>
              <dt>{tr('Modified')}</dt>
              <dd>{listDate(entry.modified)}</dd>
            </>
          )}
          {entry.created > 0 && (
            <>
              <dt>{tr('Created')}</dt>
              <dd>{listDate(entry.created)}</dd>
            </>
          )}
        </dl>
        {problem && (
          <p className="folder-card-problem" role="status">
            {trMessage(problem)}
          </p>
        )}
      </div>
      {shown.length > 0 && (
        <ul className="folder-card-contents" aria-label={tr('What is inside')}>
          {shown.slice(0, listedItems).map((item) => (
            <li key={item.path}>
              <FileIcon entry={item} size={16} />
              <FileName name={item.name} />
              <span>{item.directory ? '' : formatBytes(item.size)}</span>
            </li>
          ))}
          {shown.length > listedItems && (
            <li className="folder-card-more">
              {tr('and {value} more', {
                value: (shown.length - listedItems).toLocaleString(currentLanguage()),
              })}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

function ListedCard(props: CardProps): ReactNode {
  return <Card {...props} listing={useFolder(props.entry.path)} />;
}

/**
 * QUICK PREVIEW OF A FOLDER, on this Mac or a server: its size, how many items it holds, where it
 * is with a button that copies the path, its dates and what is inside. ⌘K and "…" work on the
 * folder it shows, as they do on a file. Render it under a `key` of the folder's path.
 */
export function FolderCard({ entry, paneID }: { entry: FileEntry; paneID?: string }): ReactNode {
  const registry = useContext(CommandsContext);
  const { path } = entry;
  // an application's or a package's own files say nothing to people
  const folder = browsable(entry);
  const [read, setRead] = useState(() => folder && !!listedEntries(path));
  useEffect(() => {
    if (!folder || read) return;
    const timer = setTimeout(() => setRead(true), readAfter);
    return () => clearTimeout(timer);
  }, [folder, read]);
  const showHidden = useViewer((state) => {
    const pane = activeWorkspace(state).panes.find((item) => item.id === paneID);
    return pane?.type === 'folder' && pane.showHidden;
  });
  useEffect(
    () =>
      registry?.register(quickPreviewSource, {
        context: () => ({
          scope: 'preview',
          workspaceID: activeWorkspace().id,
          paneID,
          path,
          selection: [],
          subject: entry,
          jobs: getState().jobs,
          clipboard: getState().clipboard,
        }),
        definitions: () => [],
      }),
    [registry, paneID, path, entry],
  );
  // measured here, once: the card is made anew when its listing comes
  const home = useViewer((state) => state.bootstrap.home);
  const automatic = entry.kind !== 'symlink' && !measuredOnRequest(path, home);
  const measurement = useShownFolderSize(entry, automatic);
  const card = { entry, showHidden, size: { measurement, automatic } };
  return read ? <ListedCard {...card} /> : <Card {...card} />;
}
