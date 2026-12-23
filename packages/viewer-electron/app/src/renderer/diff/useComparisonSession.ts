import { useCallback, useEffect, useRef, useState } from 'react';
import type { DiffSource } from '@/domain/comparison/diff';
import { ComparisonSession, type ComparisonState } from './comparison-session';

function sourceKey(source: DiffSource): string {
  switch (source.kind) {
    case 'git':
      return JSON.stringify([source.kind, source.repository, source.commit, source.path]);
    case 'file':
      return JSON.stringify([source.kind, source.path]);
    case 'empty':
      return JSON.stringify([source.kind, source.name]);
  }
}

/** Equivalent records from a workspace merge do not restart an editor session. */
function useStableSource(source: DiffSource): DiffSource {
  const key = sourceKey(source);
  const previous = useRef({ key, source });
  if (previous.current.key !== key) previous.current = { key, source };
  return previous.current.source;
}

/** The comparison of two sources, for as long as the plane shows it. `generation` starts it again. */
export function useComparisonSession(
  paneID: string,
  leftSource: DiffSource,
  rightSource: DiffSource,
  generation: number,
): { state: ComparisonState; refresh(): void } {
  const left = useStableSource(leftSource);
  const right = useStableSource(rightSource);
  const [state, setState] = useState<ComparisonState>({ status: 'loading' });
  const session = useRef<ComparisonSession | undefined>(undefined);

  useEffect(() => {
    const opened = new ComparisonSession(paneID, { left, right }, setState);
    session.current = opened;
    return () => {
      session.current = undefined;
      opened.end();
    };
  }, [paneID, left, right, generation]);

  const refresh = useCallback(() => void session.current?.refresh(), []);
  return { state, refresh };
}
