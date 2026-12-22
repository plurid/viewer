import type { TerminalStart } from '@/domain/automation/actions';
import type {
  DeclaredStartOutcome,
  DeclaredStartReference,
} from '@/domain/terminals/declared-starts';
import { getState } from '@/renderer/state/core';
import { terminalSession, terminalStarted } from './sessions';
import { definitionRunReason } from './start-authority';

/**
 * Starts a stopped terminal plane with a command its folder declares. The desktop reads the line
 * from the declaring file, asks for it once in a native dialog and types it into the new shell;
 * this side names the entry and holds the plane's terminal ready to show what the shell prints.
 */
export async function startDeclaredTerminal(
  request: TerminalStart,
  reference: DeclaredStartReference,
): Promise<DeclaredStartOutcome> {
  const reason = definitionRunReason([request.id]);
  if (reason) throw new Error(reason);
  // The desktop finds this exact plane in its saved state before it starts anything for it.
  const { flushState } = await import('@/renderer/state/persistence');
  await flushState();
  const session = await terminalSession(request, getState().settings.settings.terminals.scrollback);
  session.park?.();
  const start = window.viewer.terminalDeclaredStart(
    { ...request, cols: session.terminal.cols, rows: session.terminal.rows },
    reference,
  );
  // the plane, once it shows, waits for this instead of starting a shell of its own
  const settling = start
    .then(async (outcome) => {
      if (outcome.kind === 'started' || outcome.kind === 'running')
        await terminalStarted(request.id, session);
    })
    .catch(() => {})
    .finally(() => {
      if (session.starting === settling) session.starting = undefined;
    });
  session.starting = settling;
  const outcome = await start;
  await settling;
  return outcome;
}
