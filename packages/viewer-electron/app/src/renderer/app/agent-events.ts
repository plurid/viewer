/** What an agent asked this window to do: each request is answered once, done or refused. */
import { tr } from '@/domain/language/text';
import type { DesktopEvent } from '@/domain/contracts';
import { agentDispatchRefusal } from '@/domain/agents/safety';
import { errorMessage } from '@/domain/errors';
import type { CommandContext, CommandRegistry } from '@/renderer/commands/registry';
import { activeWorkspace, flushState, getState, report } from '@/renderer/state/store';
import { deferTerminalStart } from '@/renderer/terminals/sessions';
import { agentTerminalWork } from '@/renderer/terminals/start-authority';
import { dialogOpen } from '@/renderer/ui/modal';
import { executeAgentNavigation } from '@/renderer/workspace/agent-navigation';
import type { WorkspaceController } from '@/renderer/workspace/context';
import { commandAtAgentOrigin, resolveAgentOrigin } from './agent-origin';
import { withAgentDispatch } from './agent-dispatch';

type AgentTaskEvent = Extract<DesktopEvent, { type: 'agent-task' }>;
type AgentCommandEvent = Extract<DesktopEvent, { type: 'agent-command' }>;

export interface AgentEventHost {
  controller: WorkspaceController;
  registry: CommandRegistry;
  switchTo(workspaceID: string): Promise<void>;
  windowContext(): CommandContext;
}

/** Opens a reviewed task's planes in its workspace. */
export function openAgentTask(event: AgentTaskEvent, host: AgentEventHost): void {
  agentTerminalWork(event.id, true);
  void installTask(event, host)
    .then(
      () => window.viewer.agentCommandResult(event.id),
      (error: unknown) =>
        window.viewer.agentCommandResult(event.id, errorMessage(error).slice(0, 2000)),
    )
    .finally(() => agentTerminalWork(event.id, false))
    .catch(report);
}

async function installTask(event: AgentTaskEvent, host: AgentEventHost): Promise<void> {
  if (Date.now() > event.deadline)
    throw new Error(
      tr(
        'The request to open the task expired. Check the worktree it created before you ask again.',
      ),
    );
  if (dialogOpen())
    throw new Error(tr('Close the open dialog, then open the task’s worktree again.'));
  const destination = getState().saved.workspaces.find(
    (space) => space.id === event.bundle.workspaceID,
  );
  if (!destination) throw new Error(tr('The task’s workspace was closed or deleted.'));
  deferTerminalStart(
    destination.panes.filter((pane) => pane.type === 'terminal').map((pane) => pane.id),
  );
  if (activeWorkspace().id !== destination.id)
    await withAgentDispatch(event.id, () => host.switchTo(destination.id));
  if (Date.now() > event.deadline) throw new Error(tr('The task opening request expired.'));
  await withAgentDispatch(event.id, () => host.controller.installTaskArea(event.bundle));
  await flushState();
}

/** Runs a reviewed command or navigation at the plane it was asked for, once no dialog is open. */
export function runAgentCommand(event: AgentCommandEvent, host: AgentEventHost): void {
  const { controller, registry } = host;
  agentTerminalWork(event.id, true);
  const finish = (error?: string) => {
    agentTerminalWork(event.id, false);
    void window.viewer.agentCommandResult(event.id, error?.slice(0, 2000)).catch(report);
  };
  const failed = (error: Error) => {
    report(error);
    finish(error.message);
  };
  const deadline = performance.now() + 3000;
  const execute = () => {
    const refusal = agentDispatchRefusal(event, getState().settings.settings.customActions);
    if (refusal) {
      finish(refusal);
      return;
    }
    if (dialogOpen()) {
      if (performance.now() < deadline) requestAnimationFrame(execute);
      else {
        report(tr('Close the open dialog, then ask for the action again.'));
        finish(tr('An open dialog stopped the action.'));
      }
      return;
    }
    const { target } = event;
    const origin = resolveAgentOrigin(target, activeWorkspace(), controller);
    if (!origin) {
      report(tr('The plane this action was for is no longer open. Ask the agent again.'));
      finish(tr('The plane or folder this action was for has changed.'));
      return;
    }
    if (event.navigation) {
      void executeAgentNavigation(
        event.navigation,
        target,
        controller,
        host.switchTo,
        event.id,
        event.deadline,
      )
        .then(() => finish())
        .catch(failed);
      return;
    }
    const command = commandAtAgentOrigin(
      registry,
      event.command,
      target,
      origin,
      host.windowContext(),
    );
    const dispatched = command && {
      ...command,
      context: {
        ...command.context,
        agentDispatchID: event.id,
        agentDispatchDeadline: event.deadline,
      },
    };
    void (dispatched ? registry.run(dispatched, false) : Promise.resolve(false))
      .then((executed) =>
        finish(executed ? undefined : tr('The command no longer applies to this plane.')),
      )
      .catch(failed);
  };
  requestAnimationFrame(execute);
}
