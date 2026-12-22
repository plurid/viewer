import { tr, trMessage } from '@/domain/language/text';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { citationTarget, type ReferenceRow } from '@/domain/previews/bibliography/catalog';
import { neighbors, worksByName, type Neighbor } from '@/domain/previews/bibliography/graph';
import { plural } from '@/domain/plural';
import { IconButton } from '@/renderer/ui/primitives';
import { Icon } from '@/renderer/ui/Icon';
import type { Nearby } from './nearby';
import { researchBase, type ResearchContext, researchLabel } from './research-files';

const compactRow = 90;
const fullRow = 116;
const icons = { work: 'link', person: 'network', paper: 'pdf', citation: 'text' } as const;
type Focus = { row: ReferenceRow; person?: string };

function describe(node: Neighbor, base: string) {
  switch (node.kind) {
    case 'work':
      return [
        node.row.entry.title || tr('Untitled reference'),
        researchLabel(node.row.file, base) + ' · ' + (node.row.entry.key || node.row.entry.date),
      ];
    case 'person':
      return [node.name, tr('Show works by this name')];
    case 'paper':
      return [
        node.file.name,
        researchLabel(node.file, base) === node.file.name
          ? tr('Open PDF')
          : researchLabel(node.file, base),
      ];
    case 'citation':
      return [
        researchLabel(node.file, base) + ' · ' + tr('Line {line}', { line: node.hit.line }),
        node.hit.excerpt,
      ];
  }
}

export function CitationGraph({
  context,
  index,
  current,
  results,
  choose,
  open,
  rows,
  active,
}: {
  context: ResearchContext;
  index: ReferenceRow[];
  current: ReferenceRow;
  results: Nearby;
  choose: (row: ReferenceRow) => void;
  open: () => void;
  rows: ReferenceRow[];
  active: number;
}) {
  const [history, setHistory] = useState<Focus[]>([]);
  const [pivot, setPivot] = useState<Focus>();
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(8);
  const [zoom, setZoom] = useState(1);
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number }>(undefined);
  const base = researchBase(context);
  const person = pivot?.row === current ? pivot.person : undefined;
  const links = useMemo(
    () =>
      person
        ? worksByName(index, person)
        : neighbors(index, current, results.manuscripts, results.pdfs),
    [index, current, person, results],
  );
  const start = Math.min(
    page * pageSize,
    Math.floor(Math.max(0, links.length - 1) / pageSize) * pageSize,
  );
  const visible = links.slice(start, start + pageSize);
  const height = Math.max(
    164,
    Math.ceil(visible.length / 2) * (pageSize <= 4 ? compactRow : fullRow),
  );
  useLayoutEffect(() => {
    const view = viewport.current;
    if (!view || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const height = view.clientHeight;
      setPageSize(
        height >= fullRow * 4 ? 8 : height >= fullRow * 3 ? 6 : height >= compactRow * 2 ? 4 : 2,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(view);
    return () => observer.disconnect();
  }, []);
  const positions = visible.map((_, i) => {
    const right = i % 2;
    const count = right ? Math.floor(visible.length / 2) : Math.ceil(visible.length / 2);
    return { x: right ? 84 : 16, y: (100 * (Math.floor(i / 2) + 0.5)) / count };
  });
  useLayoutEffect(() => {
    const view = viewport.current;
    if (!view) return;
    view.scrollLeft = (view.scrollWidth - view.clientWidth) / 2;
    view.scrollTop = (view.scrollHeight - view.clientHeight) / 2;
  }, [current, person, start, pageSize, zoom]);
  function focus(next: Focus, back = false) {
    setHistory(back ? history.slice(0, -1) : [...history.slice(-39), { row: current, person }]);
    setPivot(next);
    setPage(0);
    if (current !== next.row) choose(next.row);
  }
  function visit(node: Neighbor) {
    switch (node.kind) {
      case 'person':
        return focus({ row: current, person: node.name });
      case 'work':
        return focus({ row: node.row });
      case 'citation':
        return context.openEvidence?.(citationTarget(node.file, node.hit));
      case 'paper':
        return context.openRelated?.(node.file.path, current.entry.citationKey, {
          paper: node.file,
          library: current.file,
        });
    }
  }
  const title = person || current.entry.title || tr('Untitled reference');
  return (
    <section className="citation-graph" aria-label={tr('Citation graph')}>
      <div className="graph-tools">
        <button disabled={!history.length} onClick={() => focus(history.at(-1)!, true)}>
          {tr('Back')}
        </button>
        <IconButton
          icon="left"
          label={tr('Previous reference')}
          disabled={!active}
          onClick={() => focus({ row: rows[active - 1]! })}
        />
        <span className="tabular">
          {active + 1} / {rows.length}
        </span>
        <IconButton
          icon="right"
          label={tr('Next reference')}
          disabled={active + 1 === rows.length}
          onClick={() => focus({ row: rows[active + 1]! })}
        />
        <span role="status">
          {links.length
            ? plural(links.length, person ? 'work' : 'connection')
            : tr('No connections found')}
        </span>
        {links.length > pageSize && (
          <>
            <button disabled={!start} onClick={() => setPage(start / pageSize - 1)}>
              {tr('Previous links')}
            </button>
            <span>
              {start + 1}
              {visible.length > 1 && '–' + (start + visible.length)}
            </span>
            <button
              disabled={start + visible.length === links.length}
              onClick={() => setPage(start / pageSize + 1)}
            >
              {tr('Next links')}
            </button>
          </>
        )}
        <span className="graph-zoom">
          <IconButton
            icon="zoom-out"
            label={tr('Zoom graph out')}
            disabled={zoom <= 0.5}
            onClick={() => setZoom(zoom - 0.25)}
          />
          <button onClick={() => setZoom(1)} title={tr('Reset graph zoom')}>
            {Math.round(zoom * 100)}%
          </button>
          <IconButton
            icon="zoom-in"
            label={tr('Zoom graph in')}
            disabled={zoom >= 2}
            onClick={() => setZoom(zoom + 0.25)}
          />
        </span>
      </div>
      <div
        className="graph-viewport"
        ref={viewport}
        tabIndex={0}
        onPointerDown={(e) => {
          if (e.button !== 0 || (e.target as Element).closest('button')) return;
          e.stopPropagation();
          const view = e.currentTarget;
          view.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX + view.scrollLeft, y: e.clientY + view.scrollTop };
        }}
        onPointerMove={(e) => {
          if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
          e.currentTarget.scrollLeft = drag.current.x - e.clientX;
          e.currentTarget.scrollTop = drag.current.y - e.clientY;
        }}
        onLostPointerCapture={() => {
          drag.current = undefined;
        }}
      >
        <div
          className="graph-stage"
          data-compact={pageSize <= 4}
          style={{ zoom, minHeight: height }}
        >
          <svg
            className="graph-edges"
            aria-hidden="true"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            {positions.map(({ x, y }, i) => (
              <path
                key={i}
                d={`M50,50 C${x < 50 ? 29 : 71},50 ${x < 50 ? 39 : 61},${y} ${x},${y}`}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
          <button
            className="graph-node graph-center"
            onClick={person ? () => focus({ row: current }) : open}
            title={title + ' · ' + current.file.path}
          >
            <span>
              {person ? tr('Contributor') : current.entry.key || tr('Selected reference')}
            </span>
            <strong>{title}</strong>
            <small>{person ? tr('Return to reference') : researchLabel(current.file, base)}</small>
          </button>
          {visible.map((node, i) => {
            const [name, detail] = describe(node, base);
            const { x, y } = positions[i]!;
            return (
              <button
                key={i}
                className={'graph-node graph-' + node.kind}
                style={{ left: x + '%', top: y + '%' }}
                aria-label={[node.relation, name, detail].join(' ')}
                title={name + ' · ' + detail}
                onClick={() => visit(node)}
              >
                <span>
                  <Icon name={icons[node.kind]} size={14} />
                  {node.relation}
                </span>
                <strong>{name}</strong>
                <small>{trMessage(detail)}</small>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
