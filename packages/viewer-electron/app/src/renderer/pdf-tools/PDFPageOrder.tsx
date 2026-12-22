import { tr } from '@/domain/language/text';
import { useEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { PDFDraftPage, PDFInput } from '@/domain/operations/pdf-pages';
import { IconButton } from '@/renderer/ui/primitives';

/** Dragging and the keyboard both move the same page, including its rotation and inclusion. */
export function PDFPageOrder({
  pages,
  inputs,
  active,
  onSelect,
  onChange,
  working,
}: {
  pages: PDFDraftPage[];
  inputs: PDFInput[];
  active: string;
  onSelect(id: string): void;
  onChange(update: (pages: PDFDraftPage[]) => PDFDraftPage[]): void;
  working: boolean;
}) {
  const [dragging, setDragging] = useState('');
  const [over, setOver] = useState('');
  const dragIndex = dragging ? pages.findIndex((page) => page.id === dragging) : -1;
  function endDrag() {
    setDragging('');
    setOver('');
  }
  useEffect(() => {
    if (!dragging) return;
    window.addEventListener('dragend', endDrag);
    window.addEventListener('drop', endDrag);
    return () => {
      window.removeEventListener('dragend', endDrag);
      window.removeEventListener('drop', endDrag);
    };
  }, [dragging]);
  const scroll = useRef<HTMLDivElement>(null);
  const rows = useVirtualizer({
    count: pages.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => 42,
    overscan: 8,
    getItemKey: (index) => pages[index]!.id,
  });

  const selectedIndex = pages.findIndex((page) => page.id === active);
  const selected = pages[selectedIndex];
  useEffect(() => {
    if (selectedIndex >= 0) rows.scrollToIndex(selectedIndex, { align: 'auto' });
  }, [selectedIndex, rows]);
  function update(id: string, patch: (page: PDFDraftPage) => Partial<PDFDraftPage>) {
    onChange((current) =>
      current.map((page) => (page.id === id ? { ...page, ...patch(page) } : page)),
    );
  }
  function move(id: string, target: { index: number } | { by: number }) {
    onSelect(id);
    onChange((current) => {
      const from = current.findIndex((page) => page.id === id);
      const to = 'index' in target ? target.index : from + target.by;
      if (from < 0 || from === to || to < 0 || to >= current.length) return current;
      const next = [...current];
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    });
  }
  return (
    <div className="pdf-tools-order">
      <div className="pdf-tools-order-actions">
        <span>{tr('Output order')}</span>
        <span className="toolbar-spacer" />
        <IconButton
          icon="up"
          label={tr('Move page up')}
          disabled={working || selectedIndex <= 0}
          onClick={() => move(active, { by: -1 })}
        />
        <IconButton
          icon="down"
          label={tr('Move page down')}
          disabled={working || selectedIndex < 0 || selectedIndex >= pages.length - 1}
          onClick={() => move(active, { by: 1 })}
        />
        <IconButton
          icon="rotate"
          label={tr('Rotate page clockwise')}
          disabled={working || !selected}
          onClick={() =>
            selected &&
            update(selected.id, (page) => ({
              rotate: ((page.rotate + 90) % 360) as PDFDraftPage['rotate'],
            }))
          }
        />
      </div>
      <div className="pdf-tools-list" ref={scroll} role="list" aria-label={tr('PDF output pages')}>
        <div style={{ height: rows.getTotalSize(), position: 'relative' }}>
          {rows.getVirtualItems().map((row) => {
            const page = pages[row.index]!,
              input = inputs[page.source]!;
            return (
              <div
                role="listitem"
                aria-posinset={row.index + 1}
                aria-setsize={pages.length}
                draggable={!working && pages.length > 1}
                data-insert={
                  over === page.id && dragging !== page.id
                    ? dragIndex < row.index
                      ? 'after'
                      : 'before'
                    : undefined
                }
                onDragStart={(event) => {
                  if (working) return event.preventDefault();
                  event.stopPropagation();
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('application/x-viewer-pdf-page', page.id);
                  setDragging(page.id);
                }}
                onDragOver={(event) => {
                  if (working || dragIndex < 0) return;
                  event.preventDefault();
                  event.stopPropagation();
                  event.dataTransfer.dropEffect = 'move';
                  setOver(page.id);
                }}
                onDrop={(event) => {
                  if (!dragging || dragIndex < 0) return;
                  event.preventDefault();
                  event.stopPropagation();
                  if (!working) move(dragging, { index: row.index });
                  endDrag();
                }}
                key={page.id}
                className={`pdf-tools-row${page.id === active ? ' is-active' : ''}${page.included ? '' : ' is-excluded'}`}
                style={{ height: row.size, transform: `translateY(${row.start}px)` }}
              >
                {pages.length > 1 && <span className="pdf-page-grip" aria-hidden="true" />}
                <input
                  type="checkbox"
                  aria-label={tr('Include {name} page {page}', {
                    name: input.file.name,
                    page: page.page,
                  })}
                  checked={page.included}
                  disabled={working}
                  onChange={(event) => {
                    const included = event.target.checked;
                    update(page.id, () => ({ included }));
                  }}
                />
                <button
                  title={tr('{path} · page {page}', { path: input.file.path, page: page.page })}
                  aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                  onKeyDown={(event) => {
                    if (working || !event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key))
                      return;
                    event.preventDefault();
                    event.stopPropagation();
                    move(page.id, { by: event.key === 'ArrowUp' ? -1 : 1 });
                  }}
                  aria-pressed={page.id === active}
                  onClick={() => onSelect(page.id)}
                >
                  <span>{input.file.name}</span>
                  <span className="muted">
                    {tr('Page {page}', { page: page.page })}
                    {page.rotate ? ` · +${page.rotate}°` : ''}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
