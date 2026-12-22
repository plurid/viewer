import { tr } from '@/domain/language/text';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parentPath } from '@/domain/workspaces/planes';
import type { Resource } from '@/domain/contracts';
import type { Area, ObservationFrame } from '@/domain/agents/observation';
import type { WorkPlan } from '@/domain/agents/delegation';
import { sameSourceVersion, sourceVersion } from '@/domain/files/inspection';
import { lazyComponent } from '@/renderer/ui/lazy';
import {
  collectSelection,
  sourceSelection,
  type SelectionReader,
  type SelectionPart,
} from './selection';
import type { PreviewCommand } from './contracts';

const ObservationDialog = lazyComponent(() =>
  import('@/renderer/agents/ObservationDialog').then((m) => m.ObservationDialog),
);
const WorkDialog = lazyComponent(() =>
  import('@/renderer/agents/WorkDialog').then((m) => m.WorkDialog),
);
interface Draft {
  resource: string;
  directory: string;
  content: (area?: Area) => WorkPlan['evidence'];
  frame?: ObservationFrame;
}
function visibleBounds(host: HTMLElement) {
  const bounds = host.getBoundingClientRect();
  const x = Math.ceil(Math.max(0, bounds.left)),
    y = Math.ceil(Math.max(0, bounds.top));
  const width = Math.floor(Math.min(innerWidth, bounds.right)) - x;
  const height = Math.floor(Math.min(innerHeight, bounds.bottom)) - y;
  if (width < 8 || height < 8)
    throw new Error(tr('Bring the preview into view before selecting a region.'));
  return { x, y, width, height };
}
function painted() {
  return new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
}

export function usePreviewSelection(
  resource: Resource | undefined,
  signal: AbortSignal,
  available: boolean,
) {
  const host = useRef<HTMLDivElement>(null);
  const [selections] = useState(() => new Set<SelectionReader>());
  const [draft, setDraft] = useState<Draft>();
  const text = useRef<SelectionPart | undefined>(undefined);
  const pending = useRef(false);
  useEffect(() => {
    text.current = undefined;
    if (!available || !resource) return;
    const remember = () => {
      if (!host.current) return;
      const value = sourceSelection(host.current);
      if (value) text.current = value;
      else if (
        host.current.contains(document.activeElement) &&
        !document.querySelector('dialog[open]')
      )
        text.current = undefined;
    };
    const clear = () => {
      text.current = undefined;
    };
    const node = host.current;
    node?.addEventListener('pointerdown', clear, true);
    document.addEventListener('selectionchange', remember);
    return () => {
      node?.removeEventListener('pointerdown', clear, true);
      document.removeEventListener('selectionchange', remember);
    };
  }, [resource, available]);
  const open = useCallback(
    async (region: boolean) => {
      if (!available || !resource || !host.current || signal.aborted || pending.current) return;
      pending.current = true;
      try {
        const entry = resource.entry;
        const selected = sourceSelection(host.current) ?? text.current;
        const check = async () => {
          const file = await window.viewer.stat(entry.path);
          signal.throwIfAborted();
          if (!sameSourceVersion(sourceVersion(file), sourceVersion(entry)))
            throw new Error(tr('The preview changed. Select the current version again.'));
        };
        await check();
        await painted();
        const node = host.current;
        if (!node || signal.aborted) return;
        const viewport = visibleBounds(node);
        const parts = [selected, ...[...selections].map((read) => read())];
        const content = (area?: Area) =>
          collectSelection(entry, parts, area ? { area, viewport } : undefined);
        let frame: ObservationFrame | undefined;
        if (region || !content().length) {
          const result = await window.viewer.observeRegion({ kind: 'plane', rect: viewport });
          if (result.kind !== 'frame') return;
          if (!node.isConnected || JSON.stringify(viewport) !== JSON.stringify(visibleBounds(node)))
            throw new Error(tr('The preview moved. Choose the region again.'));
          frame = { ...result.frame, name: entry.name };
          await check();
        }
        if (!signal.aborted)
          setDraft({ resource: resource.id, directory: parentPath(entry.path), content, frame });
      } finally {
        pending.current = false;
      }
    },
    [available, resource, selections, signal],
  );
  const commands = useMemo<PreviewCommand[]>(
    () =>
      available && resource
        ? [
            {
              id: 'ask-selection',
              label: tr('Ask About Selection…'),
              humanOnly: true,
              aliases: [
                'ask agents',
                'send selection',
                'use selected cells',
                'share selected text',
              ],
              run: () => open(false),
            },
            {
              id: 'select-region',
              label: tr('Select Region…'),
              humanOnly: true,
              aliases: ['capture preview', 'screen region', 'crop snapshot', 'recognize text'],
              run: () => open(true),
            },
          ]
        : [],
    [open, available, resource],
  );
  const close = () => setDraft(undefined);
  const dialog =
    draft && draft.resource === resource?.id && !signal.aborted ? (
      <Suspense fallback={null}>
        {draft.frame ? (
          <ObservationDialog
            initial={draft.frame}
            directory={draft.directory}
            context={draft.content}
            onClose={close}
          />
        ) : (
          <WorkDialog directory={draft.directory} evidence={draft.content()} onClose={close} />
        )}
      </Suspense>
    ) : null;
  return { host, selections, commands, dialog };
}
