import { useContext, useEffect } from 'react';
import type { EditorView } from '@codemirror/view';
import { WorkspaceContext } from '@/renderer/workspace/context';

/**
 * Has an editor measure its lines again once the camera is at rest. CodeMirror reads them from the
 * screen: while the plane flies in at a tilt they come out at other heights, and the line numbers
 * would stay beside the wrong lines.
 */
export function useMeasuredAtRest(views: readonly EditorView[]): void {
  const workspace = useContext(WorkspaceContext);
  useEffect(() => {
    if (!workspace || !views.length) return;
    const ended = new AbortController();
    let waiting = false;
    const measure = () => {
      if (waiting) return;
      waiting = true;
      void workspace.whenAtRest(ended.signal).then(() => {
        waiting = false;
        if (!ended.signal.aborted) for (const view of views) view.requestMeasure();
      });
    };
    measure();
    const off = workspace.subscribeEngine(measure);
    return () => {
      off();
      ended.abort();
    };
  }, [workspace, views]);
}
