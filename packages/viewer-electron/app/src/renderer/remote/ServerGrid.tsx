import { memo, useEffect, useRef, useState } from 'react';
import type { MutableRefObject, ReactNode } from 'react';
import type { FileEntry } from '../../domain/contracts';
import { fileFamily, formatBytes, kindLabel } from '../../domain/files/entries';
import { serverThumbnail } from '../../domain/remote/thumbnails';
import { getState } from '../state/store';
import { FileName } from '../ui/FileName';
import { Icon } from '../ui/Icon';
import type { IconName } from '../ui/Icon';
import { cachedServerThumbnail, requestServerThumbnail } from './server-thumbnails';
import { endServerDrag, startServerDrag } from './server-drag';
import './server-grid.css';

// a tile's room, as a folder on this Mac lays out its Grid: 142 pixels wide, 150 high and a gap
const tileWidth = 142;
const rowHeight = 157;

/**
 * A server picture's thumbnail once the desktop made it, and its icon until then or when it gets
 * none. The request stops when the tile goes: scrolled away, or its folder changed.
 */
function ServerThumbnail({ entry }: { entry: FileEntry }): ReactNode {
  const wanted = serverThumbnail(entry);
  const size = getState().settings.settings.previews.thumbnailSize;
  const [url, setURL] = useState(() => (wanted && cachedServerThumbnail(entry, size)) || '');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
    if (!wanted) {
      setURL('');
      return;
    }
    const cached = cachedServerThumbnail(entry, size);
    setURL(cached ?? '');
    if (cached !== undefined) return;
    let live = true;
    const request = requestServerThumbnail(entry, size);
    request.url.then(
      (value) => {
        if (live) setURL(value);
      },
      () => {},
    );
    return () => {
      live = false;
      request.leave();
    };
    // a picture's version is its place, identity, time and size
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.path, entry.identity, entry.modified, entry.size, wanted, size]);
  if (url && !failed)
    return <img src={url} alt="" draggable={false} onError={() => setFailed(true)} />;
  return (
    <span className={`file-icon family-${fileFamily(entry)}`}>
      <Icon name={fileFamily(entry) as IconName} size={44} />
      {entry.kind === 'symlink' && (
        <Icon name={entry.error ? 'warning' : 'alias'} size={14} className="symlink-mark" />
      )}
    </span>
  );
}

const ServerTile = memo(function ServerTile({
  entry,
  selected,
  select,
  open,
}: {
  entry: FileEntry;
  selected: boolean;
  select(entry: FileEntry): void;
  open(entry: FileEntry): void;
}) {
  return (
    <div
      className={`file-tile ${selected ? 'is-selected' : ''}`}
      role="option"
      aria-selected={selected}
      title={entry.error || undefined}
      onClick={() => select(entry)}
      onDoubleClick={() => open(entry)}
      // a folder's tile takes a drop, and every tile drags its item (server-drag.ts)
      data-server-item={entry.path}
      data-server-folder={entry.directory ? entry.path : undefined}
      draggable
      onDragStart={(event) => startServerDrag(event, [entry])}
      onDragEnd={endServerDrag}
    >
      <div className="tile-preview">
        <ServerThumbnail entry={entry} />
      </div>
      <span className="file-linked-label">
        <FileName name={entry.name} fit="two-lines" />
      </span>
      <small>{entry.directory ? kindLabel(entry) : formatBytes(entry.size)}</small>
    </div>
  );
});

/**
 * A server folder's items as tiles, a picture of up to 16 MB with its thumbnail (ADR 0023,
 * package 6). Only the rows in view are made, so only their pictures are asked for; a row that
 * scrolls away stops what its pictures were still reading.
 */
export function ServerGrid({
  entries,
  cursor,
  select,
  open,
  across,
}: {
  entries: readonly FileEntry[];
  cursor: string | undefined;
  select(entry: FileEntry): void;
  open(entry: FileEntry): void;
  /** Set to the tiles a row holds, for the arrow keys of the folder. */
  across: MutableRefObject<number>;
}): ReactNode {
  const scroll = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 720, width: 800 });
  useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const measure = () =>
      setView((current) => ({
        top: element.scrollTop,
        height: element.clientHeight || current.height,
        width: element.clientWidth || current.width,
      }));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const columns = Math.max(1, Math.floor(view.width / tileWidth));
  across.current = columns;
  const rows = Math.ceil(entries.length / columns);
  // the cursor's row is brought into view when the keys move it
  const index = cursor === undefined ? -1 : entries.findIndex((entry) => entry.path === cursor);
  useEffect(() => {
    const element = scroll.current;
    if (!element || index < 0) return;
    const top = Math.floor(index / columns) * rowHeight;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + rowHeight > element.scrollTop + element.clientHeight)
      element.scrollTop = top + rowHeight - element.clientHeight;
  }, [index, columns]);
  const first = Math.max(0, Math.floor(view.top / rowHeight) - 1);
  const last = Math.min(rows, Math.ceil((view.top + view.height) / rowHeight) + 1);
  const shown: FileEntry[][] = [];
  for (let row = first; row < last; row++)
    shown.push(entries.slice(row * columns, (row + 1) * columns));
  return (
    <div
      className="file-scroll grid-scroll server-grid"
      ref={scroll}
      role="listbox"
      aria-label="Items"
      onScroll={(event) => {
        const element = event.currentTarget;
        setView((current) => ({ ...current, top: element.scrollTop }));
      }}
    >
      <div className="server-tiles" style={{ height: rows * rowHeight }}>
        <div style={{ transform: `translateY(${first * rowHeight}px)` }}>
          {shown.map((row, offset) => (
            <div
              key={first + offset}
              className="grid-row"
              style={{
                // the tile and the gap under it, as the rows are counted above
                height: rowHeight,
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              }}
            >
              {row.map((entry) => (
                <ServerTile
                  key={entry.path}
                  entry={entry}
                  selected={entry.path === cursor}
                  select={select}
                  open={open}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
