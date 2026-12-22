import { tr } from '@/domain/language/text';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { resolveOutline, type OutlineEntry } from './outline';
import { drawPage, type PageDrawing } from './darken';
import { Loading } from '@/renderer/ui/primitives';
import type { PageColors } from '@/domain/previews/documents/dark-pages';
import { useListKeys } from '@/renderer/ui/useListKeys';

/** A page thumbnail, rendered only while its row is in view, dark as its page is. */
function Thumbnail({
  pdf,
  page,
  dark,
}: {
  pdf: PDFDocumentProxy;
  page: number;
  dark: PageColors | undefined;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let cancelled = false,
      task: PageDrawing | undefined;
    void pdf
      .getPage(page)
      .then((sheet) => {
        const target = canvas.current;
        if (cancelled || !target) return;
        const base = sheet.getViewport({ scale: 1 });
        const viewport = sheet.getViewport({
          scale: Math.min(120 / base.width, 150 / base.height),
        });
        const ratio = Math.min(2, devicePixelRatio || 1);
        target.width = Math.ceil(viewport.width * ratio);
        target.height = Math.ceil(viewport.height * ratio);
        target.style.width = `${viewport.width}px`;
        target.style.height = `${viewport.height}px`;
        task = drawPage(sheet, target, { viewport, transform: [ratio, 0, 0, ratio, 0, 0] }, dark);
        return task.promise;
      })
      .catch(() => {
        // A page that cannot render keeps an empty frame; the main view reports errors.
      });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdf, page, dark]);
  return <canvas ref={canvas} aria-hidden="true" />;
}

export function PDFThumbnails({
  pdf,
  page,
  dark,
  onSelect,
}: {
  pdf: PDFDocumentProxy;
  page: number;
  dark?: PageColors;
  onSelect(page: number): void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: pdf.numPages,
    getScrollElement: () => scroll.current,
    estimateSize: () => 182,
    overscan: 3,
  });
  useEffect(() => {
    virtual.scrollToIndex(page - 1, { align: 'auto' });
  }, [page, virtual]);
  const keyDown = useListKeys({
    labels: Array.from({ length: pdf.numPages }, (_, index) => String(index + 1)),
    active: page - 1,
    select: (index) => onSelect(index + 1),
  });
  return (
    <div
      className="pdf-thumbnails"
      ref={scroll}
      role="listbox"
      aria-label={tr('Pages')}
      // one stop for the keyboard: ↑ ↓ Home End move through the pages, not Tab
      tabIndex={0}
      onKeyDown={keyDown}
      data-pages={dark ? 'dark' : undefined}
      // the page's colour only: the selected page's outline stays in the window's accent
      style={dark ? ({ '--page': dark.page } as CSSProperties) : undefined}
    >
      <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
        {virtual.getVirtualItems().map((item) => {
          const number = item.index + 1;
          return (
            <button
              key={item.key}
              role="option"
              aria-selected={number === page}
              aria-label={tr('Page {number}', { number })}
              tabIndex={-1}
              className={number === page ? 'selected' : ''}
              style={{ position: 'absolute', top: item.start, height: item.size, width: '100%' }}
              onClick={() => onSelect(number)}
            >
              <Thumbnail pdf={pdf} page={number} dark={dark} />
              <span>{number}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function OutlineItems({
  entries,
  page,
  onSelect,
}: {
  entries: OutlineEntry[];
  page: number;
  onSelect(page: number): void;
}) {
  return (
    <ul>
      {entries.map((entry, index) => (
        <li key={index}>
          {entry.page ? (
            <button
              className={entry.page === page ? 'selected' : ''}
              onClick={() => onSelect(entry.page!)}
              title={tr('{title} · page {page}', { title: entry.title, page: entry.page })}
            >
              <span>{entry.title}</span>
              <small className="muted">{entry.page}</small>
            </button>
          ) : (
            <span className="muted">{entry.title}</span>
          )}
          {entry.children.length > 0 && (
            <OutlineItems entries={entry.children} page={page} onSelect={onSelect} />
          )}
        </li>
      ))}
    </ul>
  );
}

export function PDFOutline({
  pdf,
  page,
  onSelect,
}: {
  pdf: PDFDocumentProxy;
  page: number;
  onSelect(page: number): void;
}) {
  const [entries, setEntries] = useState<OutlineEntry[]>();
  useEffect(() => {
    let live = true;
    setEntries(undefined);
    void pdf
      .getOutline()
      .then((outline) => resolveOutline(pdf, outline ?? []))
      .then((value) => {
        if (live) setEntries(value);
      })
      .catch(() => {
        if (live) setEntries([]);
      });
    return () => {
      live = false;
    };
  }, [pdf]);
  if (!entries) return <Loading label={tr('Reading outline…')} />;
  if (!entries.length)
    return <p className="muted pdf-outline-empty">{tr('This PDF has no outline.')}</p>;
  return (
    <nav className="pdf-outline" aria-label={tr('Outline')}>
      <OutlineItems entries={entries} page={page} onSelect={onSelect} />
    </nav>
  );
}
