import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import type { ExecutionTask } from '@/domain/automation/actions';
import { announce, report } from '@/renderer/state/store';
import { followSnapshot } from '@/renderer/state/requests';
import type { DesktopEvent } from '@/domain/contracts';
import { Panel, PanelSection } from '@/renderer/ui/Panel';
import { Button, CopyButton, PathField } from '@/renderer/ui/primitives';
import { useWorkspace } from '@/renderer/workspace/context';
import { whileVisible } from '@/renderer/app/while-visible';
import { useWindowEvent } from '@/renderer/app/window-events';
import { plural } from '@/domain/plural';
import { processOutcome } from '@/renderer/ui/status-labels';
import { observeQuickCommands, quickCommandSnapshot, subscribeQuickCommand } from './quick-command';
export function ExecutionPanel() {
  const workspace = useWorkspace();
  const quick = useSyncExternalStore(subscribeQuickCommand, quickCommandSnapshot);
  const [tasks, setTasks] = useState<ExecutionTask[]>([]);
  useEffect(() => observeQuickCommands(tasks), [tasks]);
  const [expanded, setExpanded] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [now, setNow] = useState(Date.now);
  useWindowEvent('viewer:command-progress', () => {
    if (!tasks.length) return announce(tr('No command has run since Viewer opened.'));
    setDismissed(false);
    setExpanded(true);
  });
  const running = tasks.filter((task) => task.status === 'running').length;
  const timed = running > 0 && expanded && !dismissed && !quick.visible;
  // before paint, so an opened panel never shows the seconds it was closed at
  useLayoutEffect(() => {
    if (!timed) return;
    const tick = () => setNow(Date.now());
    tick();
    return whileVisible(tick, 1000);
  }, [timed]);
  useEffect(() => {
    const following = followSnapshot<ExecutionTask[], DesktopEvent>({
      load: () => window.viewer.executionList(),
      subscribe: (listener) => window.viewer.onEvent(listener),
      apply: (tasks, event) => {
        if (event.type !== 'execution') return tasks;
        return tasks.some((task) => task.id === event.task.id)
          ? tasks.map((task) => (task.id === event.task.id ? event.task : task))
          : [...tasks, event.task].slice(-20);
      },
      set: setTasks,
      failed: report,
    });
    const unsubscribe = window.viewer.onEvent((event) => {
      if (event.type === 'execution') setDismissed(false);
    });
    return () => {
      following.stop();
      unsubscribe();
    };
  }, []);
  if (!tasks.length || dismissed || quick.visible) return null;
  return (
    <Panel
      className="execution-panel"
      label={tr('Command Progress')}
      title={
        running
          ? tr('{count} running', { count: plural(running, 'command') })
          : tasks.at(-1)!.title + ': ' + processOutcome(tasks.at(-1)!)
      }
      collapsed={!expanded}
      onCollapsedChange={(collapsed) => setExpanded(!collapsed)}
      onClose={() => setDismissed(true)}
      closeLabel={tr('Hide command progress')}
    >
      {expanded &&
        tasks.map((task) => (
          <PanelSection
            key={task.id}
            title={task.title}
            meta={
              <>
                {processOutcome(task)}
                {task.started !== undefined
                  ? ` · ${Math.max(0, Math.round(((task.ended ?? now) - task.started) / 1000))}s`
                  : ''}
              </>
            }
          >
            {task.error && <p role="alert">{trMessage(task.error)}</p>}
            {task.directory && <PathField className="muted" path={task.directory} />}
            {task.truncated && <p role="status">{tr('Showing the last 256 KiB of output.')}</p>}
            {(task.status === 'running' || task.command || !!task.output) && (
              <div className="execution-actions">
                {task.status === 'running' && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      void window.viewer.executionCancel(task.id).catch(report);
                    }}
                  >
                    {tr('Stop')}
                  </Button>
                )}
                {task.command && (
                  <button onClick={() => workspace.openReceipt(task.id, task.directory)}>
                    {tr('Open Receipt')}
                  </button>
                )}
                {!!task.output && (
                  <CopyButton
                    appearance="text"
                    label={tr('Copy Output')}
                    copy={{ text: task.output }}
                  />
                )}
              </div>
            )}
            {task.output && <pre>{task.output}</pre>}
          </PanelSection>
        ))}
    </Panel>
  );
}
