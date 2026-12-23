import { alongReading, readingKey } from '@/renderer/ui/reading-direction';
import { tr } from '@/domain/language/text';
import { FileName } from '@/renderer/ui/FileName';
import { useRef, type ReactNode } from 'react';
import type { FileEntry } from '@/domain/contracts';
import { browserColumnWidth } from '@/domain/preferences/folder-presentation';
import { updateFolderPresentation, useFolderPresentation } from '@/renderer/state/store';
import { measureLocalX, type Point } from '@/renderer/ui/projectedResize';
import { baseName } from '@/domain/workspaces/planes';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import { placeName } from '@/renderer/remote/transfer-commands';
/** The geometry adapter is shared with list/sidebar resizing; movement never writes React state. */
export function BrowserColumn({
  path,
  paneID,
  entries,
  active = false,
  onActivate,
  children,
}: {
  path: string;
  /** The files plane it stands in, whose own width a server's column has. */
  paneID?: string;
  entries: FileEntry[];
  active?: boolean;
  onActivate(): void;
  children: ReactNode;
}) {
  const preferences = useFolderPresentation(path, paneID);
  // a server's top folder goes by the server's name
  const name = hasRemoteLocationScheme(path) ? placeName(path) : baseName(path);
  const element = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    x: number;
    width: number;
    latest: number;
    localX(point: Point): number | undefined;
    targets: HTMLElement[];
    widths: number[];
  } | null>(null);
  const commit = (targets: HTMLElement[], width: number) => {
    for (const target of targets)
      updateFolderPresentation(target.dataset.folderPath!, { columnWidth: width }, paneID);
  };
  return (
    <div
      ref={element}
      className={`file-column ${active ? 'is-active-column' : 'is-ancestor-column'}`}
      aria-label={
        active ? tr('{name}, current column', { name }) : tr('{name}, ancestor column', { name })
      }
      data-folder-path={path}
      style={{ width: preferences.columnWidth }}
      // On the click, never the press: another current column can take the preview away, and the
      // strip would move under the pointer before the click landed. A row's click chooses its column.
      onClick={(event) => {
        if (!(event.target as Element).closest('[data-file-path]')) onActivate();
      }}
      // A menu acts on the column it opens in.
      onContextMenuCapture={onActivate}
    >
      <button className="column-title" aria-current={active ? 'location' : undefined}>
        <FileName name={name} />
      </button>
      {children}
      <button
        className="browser-column-resizer"
        role="separator"
        aria-label={tr('Resize {name} browsing column', { name })}
        aria-orientation="vertical"
        aria-valuemin={160}
        aria-valuemax={1600}
        aria-valuenow={preferences.columnWidth}
        title={tr('Drag to resize, ⌥-drag to resize all columns, double-click to fit names')}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => {
          const column = element.current!;
          const canvas = document.createElement('canvas').getContext('2d')!;
          canvas.font = getComputedStyle(column.querySelector('.file-name') || column).font;
          const width = browserColumnWidth(
            entries.reduce(
              (width, entry) => Math.max(width, canvas.measureText(entry.name).width + 88),
              160,
            ),
          );
          commit(
            event.altKey
              ? [...column.parentElement!.querySelectorAll<HTMLElement>('.file-column')]
              : [column],
            width,
          );
        }}
        onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          event.stopPropagation();
          const width =
            event.key === 'Home'
              ? 160
              : event.key === 'End'
                ? 1600
                : browserColumnWidth(
                    preferences.columnWidth +
                      (readingKey(event.key) === 'ArrowRight' ? 1 : -1) *
                        (event.shiftKey ? 50 : 10),
                  );
          commit(
            event.altKey
              ? [...element.current!.parentElement!.querySelectorAll<HTMLElement>('.file-column')]
              : [element.current!],
            width,
          );
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          const column = element.current!;
          const localX = measureLocalX(column.parentElement!);
          const x = localX({ x: event.clientX, y: event.clientY });
          if (x === undefined) return;
          const targets = event.altKey
            ? [...column.parentElement!.querySelectorAll<HTMLElement>('.file-column')]
            : [column];
          drag.current = {
            x,
            width: column.offsetWidth,
            latest: column.offsetWidth,
            localX,
            targets,
            widths: targets.map((target) => target.offsetWidth),
          };
          event.currentTarget.setPointerCapture(event.pointerId);
          event.currentTarget.focus({ preventScroll: true });
        }}
        onPointerMove={(event) => {
          const value = drag.current;
          if (!value) return;
          event.stopPropagation();
          const x = value.localX({ x: event.clientX, y: event.clientY });
          if (x === undefined) return;
          value.latest = browserColumnWidth(value.width + alongReading(x - value.x));
          for (const target of value.targets) target.style.width = value.latest + 'px';
          event.currentTarget.setAttribute('aria-valuenow', String(value.latest));
        }}
        onPointerUp={() => {
          const value = drag.current;
          drag.current = null;
          if (value) commit(value.targets, value.latest);
        }}
        onPointerCancel={() => {
          const value = drag.current;
          drag.current = null;
          value?.targets.forEach((target, index) => {
            target.style.width = value.widths[index] + 'px';
          });
        }}
      />
    </div>
  );
}
