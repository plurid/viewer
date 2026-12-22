import { tr } from '@/domain/language/text';
import type { PluridApplicationHandle } from '@plurid/plurid-react';
import type { TreePlane } from '@plurid/plurid-data';
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { paneTitle } from '@/domain/workspaces/planes';
import { useViewer, activeWorkspace, report } from '@/renderer/state/store';
import { useWorkspace } from '@/renderer/workspace/context';
import { hostID } from '@/renderer/workspace/tree';

export function OverviewSearch({
  api,
  map,
  close,
}: {
  api: PluridApplicationHandle;
  map: HTMLElement;
  close: () => void;
}) {
  const workspace = useWorkspace();
  const tree = useSyncExternalStore(api.store.subscribe, api.tree.get);
  const space = useViewer(activeWorkspace);
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => {
    const panes = new Map(space.panes.map((p) => [p.id, p]));
    const result: {
      id: string;
      engineID: string;
      label: string;
      path: string;
      parent: string;
      branch: boolean;
    }[] = [];
    const visit = (node: TreePlane, parent: string) => {
      const pane = panes.get(hostID(node));
      if (!pane) return;
      const label = paneTitle(
        pane,
        pane.type === 'collection'
          ? space.collections?.find((c) => c.id === pane.collectionID)?.name
          : undefined,
      );
      if (node.show && !node.pinned)
        result.push({
          id: pane.id,
          engineID: node.planeID,
          label,
          path: pane.type === 'browser' ? pane.url : pane.path,
          parent,
          branch: !!node.children?.length,
        });
      for (const child of node.children ?? []) visit(child, label);
    };
    for (const root of tree) visit(root, '');
    return result;
  }, [tree, space.panes, space.collections]);
  const matches = useMemo(
    () =>
      rows.filter((row) =>
        [row.label, row.path, row.parent]
          .join(' ')
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
      ),
    [rows, query],
  );
  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    const hits = new Set(matches.map((row) => row.engineID));
    const dots = map.querySelectorAll<HTMLElement>('[data-plurid-minimap-plane]');
    for (const dot of dots)
      if (query.trim()) dot.dataset.searchHit = String(hits.has(dot.dataset.pluridMinimapPlane!));
    return () => {
      for (const dot of dots) delete dot.dataset.searchHit;
    };
  }, [map, matches, query]);
  function go(id: string, engineID: string) {
    const dot = [...map.querySelectorAll<HTMLElement>('[data-plurid-minimap-plane]')].find(
      (item) => item.dataset.pluridMinimapPlane === engineID,
    );
    if (dot) dot.click();
    else {
      close();
      workspace.focusPane(id, { activate: true, jump: true });
    }
  }
  return createPortal(
    <>
      <div className="overview-navigation">
        <small role="status">
          {tr('{count} of {count2} planes', { count: matches.length, count2: rows.length })}
        </small>
        {(['previous', 'next'] as const).map((direction) => (
          <button
            key={direction}
            disabled={!workspace.hasView(direction)}
            onClick={() => {
              close();
              workspace.travelView(direction);
            }}
          >
            {direction === 'previous' ? tr('Previous View') : tr('Next View')}
          </button>
        ))}
      </div>
      <div
        className="overview-search"
        onKeyDown={(event) => {
          if (event.key === 'Escape') return;
          event.stopPropagation();
          const items = [...list.current!.querySelectorAll<HTMLElement>('button[data-result]')];
          if (event.key === 'Enter' && event.target === input.current) {
            event.preventDefault();
            items[0]?.click();
          }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const index = items.findIndex((item) => item === document.activeElement);
            const next =
              event.key === 'ArrowDown' ? Math.min(items.length - 1, index + 1) : index - 1;
            (items[next] ?? input.current)?.focus();
          }
        }}
      >
        <input
          ref={input}
          type="search"
          aria-label={tr('Find a plane')}
          placeholder={tr('Find a plane or path')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div ref={list} className="overview-results">
          {!matches.length && <p role="status">{tr('No matching planes')}</p>}
          {matches.map((row) => (
            <div key={row.id}>
              <button data-result="" title={row.path} onClick={() => go(row.id, row.engineID)}>
                <span>{row.label}</span>
                <small>{row.parent ? tr('From {parent}', { parent: row.parent }) : row.path}</small>
              </button>
              {row.branch && (
                <button
                  aria-label={tr('Frame branch of {label}', { label: row.label })}
                  onClick={() => {
                    close();
                    try {
                      workspace.frameGroup(row.id);
                    } catch (error) {
                      report(error);
                    }
                  }}
                >
                  {tr('Frame Branch')}
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </>,
    map,
  );
}
