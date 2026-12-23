import { alongReading, readingKey } from '@/renderer/ui/reading-direction';
import { tr } from '@/domain/language/text';
import { Icon } from '@/renderer/ui/Icon';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { ListColumn, SortKey, UIPreferences } from '@/domain/contracts';
import {
  columnMaximum,
  columnMinimum,
  columnWidth,
  listColumns,
  listLayout,
  visibleListColumns,
} from '@/domain/preferences/list-columns';
import { columnCommandIDs } from '@/renderer/commands/columns';
import {
  activeWorkspace,
  updateFolderPresentation,
  useFolderPresentation,
  changePreferences,
  useViewer,
} from '@/renderer/state/store';
import { ContextMenu } from '@/renderer/ui/ContextMenu';
import { measureLocalX, type Point } from '@/renderer/ui/projectedResize';

/** One grid and horizontal viewport for headers and virtualized folder/search rows. */
export function FileTable({
  paneID,
  children,
  enabled = true,
  sort,
  descending,
  onSort,
}: {
  paneID: string;
  children: ReactNode;
  enabled?: boolean;
  sort?: SortKey;
  descending?: boolean;
  onSort?(column: SortKey): void;
}) {
  const folder = useViewer((state) =>
    activeWorkspace(state).panes.find((pane) => pane.id === paneID),
  );
  const presentation = useFolderPresentation(folder?.type === 'folder' ? folder.path : '', paneID);
  const preferences = presentation.list;
  const { visible, order } = preferences;
  const gitEnabled = useViewer((state) => state.settings.settings.git.enabled);
  // Widths change while resizing; only visibility and order decide the columns.
  const columns = useMemo(
    () => visibleListColumns({ visible, order }, gitEnabled),
    [visible, order, gitEnabled],
  );
  const table = useRef<HTMLDivElement>(null);
  const resize = useRef<{
    column: ListColumn;
    x: number;
    width: number;
    latest: number;
    before: UIPreferences['list']['widths'];
    localX(point: Point): number | undefined;
  } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const layout = listLayout(columns, preferences.widths);
  const apply = (widths: UIPreferences['list']['widths']) => {
    const value = listLayout(columns, widths);
    table.current?.style.setProperty('--file-columns', value.template);
    table.current?.style.setProperty('--file-minimum', value.minimum + 'px');
  };
  const save = (column: ListColumn, width: number) =>
    folder?.type === 'folder'
      ? updateFolderPresentation(
          folder.path,
          { list: { widths: { ...preferences.widths, [column]: width } } },
          paneID,
        )
      : changePreferences((ui) => ({
          ...ui,
          list: { ...ui.list, widths: { ...ui.list.widths, [column]: width } },
        }));
  useEffect(() => {
    const head = table.current?.querySelector<HTMLElement>('.file-head');
    if (head)
      table.current?.style.setProperty('--file-gutter', head.offsetWidth - head.clientWidth + 'px');
  }, [enabled]);
  if (!enabled) return children;
  return (
    <div
      className="file-table"
      ref={table}
      data-wrap-names={preferences.wrapNames}
      style={
        {
          '--file-columns': layout.template,
          '--file-minimum': layout.minimum + 'px',
        } as CSSProperties
      }
    >
      <div className="file-table-content">
        <div
          className="file-head"
          role="row"
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setMenu({ x: event.clientX, y: event.clientY });
          }}
        >
          {columns.map((column) => {
            const definition = listColumns.find((item) => item.id === column)!;
            return (
              <div
                className="file-heading"
                role="columnheader"
                aria-sort={sort === column ? (descending ? 'descending' : 'ascending') : undefined}
                data-column={column}
                key={column}
                onDragOver={(event) => {
                  if (event.dataTransfer.types.includes('application/x-viewer-column'))
                    event.preventDefault();
                }}
                onDrop={(event) => {
                  const moved = event.dataTransfer.getData(
                    'application/x-viewer-column',
                  ) as ListColumn;
                  if (
                    !listColumns.some((column) => column.id === moved) ||
                    moved === 'name' ||
                    column === 'name'
                  )
                    return;
                  event.preventDefault();
                  event.stopPropagation();
                  const order = visibleListColumns(preferences, gitEnabled).filter(
                    (item) => item !== moved,
                  );
                  order.splice(order.indexOf(column), 0, moved);
                  if (folder?.type === 'folder')
                    updateFolderPresentation(
                      folder.path,
                      { list: { ...preferences, order } },
                      paneID,
                    );
                }}
              >
                {onSort && column !== 'git' ? (
                  <button
                    className="column-label"
                    draggable={column !== 'name'}
                    onDragStart={(event) => {
                      event.dataTransfer.setData('application/x-viewer-column', column);
                      event.dataTransfer.effectAllowed = 'move';
                      event.stopPropagation();
                    }}
                    onClick={() => onSort(column)}
                  >
                    <span className="column-heading-text">{definition.label}</span>
                    {/* A reserved slot keeps the label still when the sort changes. */}
                    <span className="sort-chevron" aria-hidden="true">
                      {sort === column && <Icon name={descending ? 'down' : 'up'} size={11} />}
                    </span>
                  </button>
                ) : (
                  <span className="column-label">{definition.label}</span>
                )}
                <button
                  type="button"
                  className="column-resizer"
                  role="separator"
                  aria-label={tr('Resize {label} column', { label: definition.label })}
                  aria-orientation="vertical"
                  aria-valuemin={columnMinimum(column)}
                  aria-valuemax={columnMaximum(column)}
                  aria-valuenow={preferences.widths[column] || undefined}
                  title={tr('Drag to resize; double-click to reset')}
                  onClick={(event) => event.stopPropagation()}
                  onDoubleClick={() => save(column, definition.width)}
                  onKeyDown={(event) => {
                    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                    event.preventDefault();
                    event.stopPropagation();
                    const width = event.currentTarget.parentElement!.offsetWidth;
                    save(
                      column,
                      event.key === 'Home'
                        ? columnMinimum(column)
                        : event.key === 'End'
                          ? columnMaximum(column)
                          : columnWidth(
                              column,
                              width +
                                (readingKey(event.key) === 'ArrowRight' ? 1 : -1) *
                                  (event.shiftKey ? 50 : 10),
                            ),
                    );
                  }}
                  onPointerDown={(event) => {
                    if (event.button !== 0 || !table.current) return;
                    event.preventDefault();
                    event.stopPropagation();
                    const localX = measureLocalX(table.current);
                    const x = localX({ x: event.clientX, y: event.clientY });
                    if (x === undefined) return;
                    const width = event.currentTarget.parentElement!.offsetWidth;
                    resize.current = {
                      column,
                      x,
                      width,
                      latest: width,
                      before: preferences.widths,
                      localX,
                    };
                    event.currentTarget.setPointerCapture(event.pointerId);
                    event.currentTarget.focus({ preventScroll: true });
                  }}
                  onPointerMove={(event) => {
                    const drag = resize.current;
                    if (!drag) return;
                    event.stopPropagation();
                    const x = drag.localX({ x: event.clientX, y: event.clientY });
                    if (x === undefined) return;
                    drag.latest = columnWidth(column, drag.width + alongReading(x - drag.x));
                    apply({ ...drag.before, [column]: drag.latest });
                    event.currentTarget.setAttribute('aria-valuenow', String(drag.latest));
                  }}
                  onPointerUp={() => {
                    const drag = resize.current;
                    resize.current = null;
                    if (drag) save(drag.column, drag.latest);
                  }}
                  onPointerCancel={() => {
                    const drag = resize.current;
                    resize.current = null;
                    if (drag) apply(drag.before);
                  }}
                />
              </div>
            );
          })}
        </div>
        {children}
      </div>
      {menu && (
        <ContextMenu
          position={menu}
          request={{ paneID, ids: columnCommandIDs }}
          choiceList
          label={tr('List columns')}
          onClose={() => setMenu(undefined)}
        />
      )}
    </div>
  );
}
