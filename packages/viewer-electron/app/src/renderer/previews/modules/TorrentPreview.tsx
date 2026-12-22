import { currentLanguage, tr } from '@/domain/language/text';
import { useRef } from 'react';
import type { ReactNode } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { PreviewContext } from '@/renderer/previews/contracts';
import type { TorrentFacts } from '@/domain/previews/data/torrent';
import { formatBytes } from '@/domain/files/entries';
import { Loading } from '@/renderer/ui/primitives';
import { PreviewFailure } from '@/renderer/previews/PreviewFailure';
import { plural } from '@/domain/plural';
import { PreviewToolbar } from '@/renderer/previews/controls';
import { usePreviewScroll } from '@/renderer/previews/scroll';
import { dateText, useInspected } from '@/renderer/previews/useInspected';
import './inspection.css';
import { FileName } from '@/renderer/ui/FileName';

const rowHeight = 28;
const versions: Readonly<Record<TorrentFacts['version'], string>> = {
  v1: 'BitTorrent v1',
  v2: 'BitTorrent v2',
  hybrid: 'BitTorrent v1 and v2',
};

function Facts({ facts }: { facts: readonly (readonly [string, ReactNode])[] }) {
  return (
    <dl className="inspection-facts">
      {facts.map(
        ([label, value]) =>
          value !== undefined &&
          value !== '' && (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

function Files({ torrent, context }: { torrent: TorrentFacts; context: PreviewContext }) {
  const scroll = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: torrent.files.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => rowHeight,
    overscan: 12,
  });
  usePreviewScroll(context.state, scroll, 'torrent');
  return (
    <div className="torrent-files" ref={scroll} role="list" aria-label={tr('Files')} tabIndex={0}>
      <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
        {virtual.getVirtualItems().map((item) => {
          const file = torrent.files[item.index]!;
          return (
            <div
              key={item.key}
              role="listitem"
              className="torrent-file"
              style={{
                position: 'absolute',
                top: item.start,
                left: 0,
                right: 0,
                height: rowHeight,
              }}
            >
              {/* its own name first, losing its middle; the folders in the torrent after it */}
              <span className="torrent-file-name" title={file.path}>
                <FileName name={file.path.slice(file.path.lastIndexOf('/') + 1) || file.path} />
                {file.path.includes('/') && (
                  <small className="muted">{file.path.slice(0, file.path.lastIndexOf('/'))}</small>
                )}
              </span>
              <span className="tabular">{formatBytes(file.size)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * A torrent's metainfo: its name, size, pieces, files, trackers and info-hash. Trackers and web
 * seeds are only listed: Viewer contacts none of them.
 */
export default function TorrentPreview(context: PreviewContext) {
  const inspection = useInspected(context, 'torrent');
  if (inspection.status === 'loading') return <Loading label={tr('Reading torrent…')} />;
  if (inspection.status === 'failed')
    return (
      <PreviewFailure
        context={context}
        icon="warning"
        title={tr("Can't read this torrent")}
        detail={inspection.message}
      />
    );
  const torrent = inspection.file;
  const addresses = (items: readonly string[]) =>
    items.length ? (
      <ul>
        {items.map((item) => (
          <li key={item} className="inspection-mono">
            {item}
          </li>
        ))}
      </ul>
    ) : undefined;
  return (
    <div className="inspection-viewer">
      <PreviewToolbar context={context}>
        <span className="toolbar-spacer" />
        <span className="muted tabular">
          {plural(torrent.fileCount, 'file', 'files')} · {formatBytes(torrent.size)}
        </span>
      </PreviewToolbar>
      <div className="inspection-scroll torrent-summary">
        <article className="inspection-card" aria-label={tr('Torrent')}>
          <header>
            <h3>{torrent.name || tr('Untitled torrent')}</h3>
            {torrent.private && <span className="inspection-badge">{tr('Private')}</span>}
          </header>
          <Facts
            facts={[
              [
                tr('Total size'),
                tr('{formatBytes} ({size} bytes)', {
                  formatBytes: formatBytes(torrent.size),
                  size: torrent.size.toLocaleString(currentLanguage()),
                }),
              ],
              [
                tr('Piece size'),
                torrent.pieceSize
                  ? `${formatBytes(torrent.pieceSize)}${torrent.pieces ? `, ${plural(torrent.pieces, 'piece', 'pieces')}` : ''}`
                  : undefined,
              ],
              [tr('Files'), torrent.fileCount.toLocaleString(currentLanguage())],
              [tr('Format'), versions[torrent.version]],
              [tr('Created'), dateText(torrent.created)],
              [tr('Created by'), torrent.createdBy],
              [tr('Comment'), torrent.comment],
              [
                'Info-hash',
                torrent.infoHash && <span className="inspection-mono">{torrent.infoHash}</span>,
              ],
              [
                'Info-hash (v2)',
                torrent.infoHashV2 && <span className="inspection-mono">{torrent.infoHashV2}</span>,
              ],
              [tr('Trackers'), addresses(torrent.trackers)],
              [tr('Web seeds'), addresses(torrent.seeds)],
            ]}
          />
          <p className="inspection-note">
            {tr('Viewer does not contact the trackers or web seeds.')}
          </p>
        </article>
        {torrent.fileCount > torrent.files.length && (
          <p className="inspection-note">
            {tr('Showing the first {count} files.', {
              count: torrent.files.length.toLocaleString(currentLanguage()),
            })}
          </p>
        )}
      </div>
      <Files torrent={torrent} context={context} />
    </div>
  );
}
