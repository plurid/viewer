import { tr, trMessage } from '@/domain/language/text';
import { previewProblem } from '@/renderer/previews/preview-problem';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { ArchiveEntry, ArchiveListing, Resource } from '@/domain/contracts';
import {
  closedEntryDetails,
  closedEntryLabels,
  closedEntryMessage,
  closedSummary,
  encryptedArchiveMessage,
} from '@/domain/files/archive-limits';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import type { LockedArchive } from '@/renderer/commands/archives';
import { extractArchives } from '@/renderer/commands/archives';
import { ArchivePasswordDialog } from '@/renderer/explorer/ArchivePasswordDialog';
import { formatBytes } from '@/domain/files/entries';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { PreviewHost } from '@/renderer/previews/PreviewHost';
import { PreviewToolbar } from '@/renderer/previews/controls';
import { headerItem } from '@/renderer/workspace/header-overflow';
import { IconButton, Loading } from '@/renderer/ui/primitives';
import { PreviewFailure } from '@/renderer/previews/PreviewFailure';
import { report } from '@/renderer/state/store';
import { plural } from '@/domain/plural';
import { Icon } from '@/renderer/ui/Icon';
import { FileName } from '@/renderer/ui/FileName';

/** An archive entry's own name, `Button.tsx` for `src/components/Button.tsx/`. */
function entryBase(name: string): string {
  const trimmed = name.replace(/\/+$/, '');
  return trimmed.slice(trimmed.lastIndexOf('/') + 1) || name;
}
/** The folders inside the archive that hold it, `src/components`, or nothing at its root. */
function entryFolder(name: string): string {
  const trimmed = name.replace(/\/+$/, '');
  return trimmed.includes('/') ? trimmed.slice(0, trimmed.lastIndexOf('/')) : '';
}
/** Why a row does not open, for its tooltip: a folder, or the reason its archive gives. */
function closedDetail(entry: ArchiveEntry): string {
  if (entry.directory) return tr('A folder doesn’t open here.');
  return tr(entry.closed ? closedEntryDetails[entry.closed] : closedEntryMessage);
}
export default function ArchivePreview(context: PreviewContext) {
  const { resource, services, signal, active } = context;
  const [listing, setListing] = useState<ArchiveListing | null>(null);
  const [error, setError] = useState('');
  const [entryError, setEntryError] = useState('');
  const [query, setQuery] = useState('');
  const [child, setChild] = useState<Resource | null>(null);
  const [opening, setOpening] = useState(false);
  const [locked, setLocked] = useState<LockedArchive[]>();
  const ref = useRef<HTMLDivElement>(null);
  const selected = useRef<Resource | null>(null);
  // where the list was when an entry opened, so Back returns there, not to the top
  const listScroll = useRef(0);
  useEffect(() => {
    void services
      .archive(resource.id)
      .then((value) => {
        if (!signal.aborted) setListing(value);
      })
      .catch((error) => {
        if (!signal.aborted)
          setError(
            previewProblem(error, tr("Viewer couldn't read the list of files in this archive.")),
          );
      });
    return () => {
      if (selected.current) void services.release(selected.current.id);
    };
  }, [resource.id, services, signal]);
  const entries =
    listing?.entries.filter((entry) =>
      entry.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
    ) ?? [];
  useLayoutEffect(() => {
    if (!child && ref.current && listScroll.current) ref.current.scrollTop = listScroll.current;
  }, [child]);
  // a file of this Mac: not an entry of another archive, an attachment or a server's file
  const own = !!context.openInApp && !hasRemoteLocationScheme(resource.entry.path);
  const extract = async () => {
    const waiting = await extractArchives([resource.entry]);
    if (!signal.aborted && waiting.length) setLocked(waiting);
  };
  const extractButton = own && (
    <button type="button" onClick={() => void extract().catch(report)}>
      {tr('Extract Here…')}
    </button>
  );
  const passwords = locked && (
    <ArchivePasswordDialog archives={locked} onClose={() => setLocked(undefined)} />
  );
  const virtual = useVirtualizer({
    count: entries.length,
    getScrollElement: () => ref.current,
    estimateSize: () => 36,
    overscan: 10,
  });
  const sealed = error === tr(encryptedArchiveMessage);
  if (error)
    return (
      <PreviewFailure
        context={context}
        icon="archive"
        title={sealed ? tr('This archive needs a password') : tr("Can't read this archive")}
        detail={error}
      >
        {sealed && extractButton}
        {passwords}
      </PreviewFailure>
    );
  if (!listing) return <Loading label={tr('Reading archive index…')} />;
  const closed = closedSummary(listing.entries);
  if (child)
    return (
      <div className="archive-child">
        <PreviewToolbar context={context}>
          <IconButton
            icon="left"
            label={tr('Back to archive')}
            onClick={() => {
              setChild(null);
              void services.release(child.id);
              selected.current = null;
            }}
          />
          <span {...headerItem('archive-child', 9, 'detail')}>{child.entry.name}</span>
        </PreviewToolbar>
        {/* the archive's own footer is the plane's; the entry adds no second one */}
        <PreviewHost resource={child} active={active} renderFooter={() => null} />
      </div>
    );
  return (
    <div className="archive-viewer">
      <PreviewToolbar context={context}>
        <span className="muted" {...headerItem('archive-count', 9, 'detail')}>
          {plural(listing.entries.length, 'entry', 'entries')}
        </span>
        <span className="toolbar-spacer" />
        <input
          aria-label={tr('Filter archive entries')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={tr('Filter archive')}
        />
      </PreviewToolbar>
      {listing.truncated && (
        <p className="inline-warning">{tr('Showing the first 20,000 entries.')}</p>
      )}
      {closed && (
        <p className="inline-warning archive-closed">
          <span>{closed}</span>
          {listing.entries.some((entry) => entry.closed === 'encrypted') && extractButton}
        </p>
      )}
      {passwords}
      {/* over the list, so the rows stay under the pointer while an entry opens */}
      {opening && (
        <div className="archive-opening">
          <Loading label={tr('Opening entry…')} />
        </div>
      )}
      {entryError && (
        <p className="inline-warning" role="alert">
          {trMessage(entryError)}
        </p>
      )}
      <div className="archive-scroll" ref={ref}>
        <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
          {virtual.getVirtualItems().map((item) => {
            const entry = entries[item.index];
            if (!entry) return null;
            return (
              <button
                className="archive-row"
                key={item.key}
                disabled={!entry.previewable || opening}
                style={{ position: 'absolute', top: item.start, height: item.size, width: '100%' }}
                onClick={async () => {
                  setOpening(true);
                  setEntryError('');
                  try {
                    const value = await services.archiveEntry(resource.id, entry.name);
                    if (signal.aborted) {
                      await services.release(value.id);
                      return;
                    }
                    selected.current = value;
                    listScroll.current = ref.current?.scrollTop ?? 0;
                    setChild(value);
                  } catch (error) {
                    if (!signal.aborted)
                      setEntryError(
                        previewProblem(
                          error,
                          tr("Viewer couldn't read this file from the archive."),
                        ),
                      );
                  } finally {
                    if (!signal.aborted) setOpening(false);
                  }
                }}
                title={entry.previewable ? entry.name : `${entry.name}. ${closedDetail(entry)}`}
              >
                <Icon name={entry.directory ? 'folder' : 'file'} />
                {/* its own name first, losing its middle; the folder inside the archive after it */}
                <span className="archive-entry-name">
                  <FileName name={entryBase(entry.name)} />
                  {entryFolder(entry.name) && (
                    <small className="muted">{entryFolder(entry.name)}</small>
                  )}
                </span>
                <span className="muted tabular">
                  {entry.directory
                    ? tr('Folder')
                    : entry.closed
                      ? tr(closedEntryLabels[entry.closed])
                      : formatBytes(entry.size)}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
