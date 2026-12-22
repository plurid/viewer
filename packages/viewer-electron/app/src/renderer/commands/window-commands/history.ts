import { tr } from '@/domain/language/text';
import { canPause } from '@/domain/operations/jobs';
import type { OperationJob } from '@/domain/contracts';
import { titleCase } from '@/domain/title-case';
import { getState, setOperationsOpen } from '@/renderer/state/store';
import { redoableTime, undoableTime } from '@/renderer/state/jobs';
import { lastLensRedo, lastLensUndo, redoLens, undoLens } from '@/renderer/state/lenses';
import type { CommandDefinition } from '@/renderer/commands/registry';
import type { WindowScopes } from './scope';
import { forgetSuggestions, showHiddenInsights } from '@/renderer/commands/history';
import { hasHiddenOffers } from '@/renderer/workspace/workspace-offer';

/** Undo and Redo pick the most recent action, whether a file operation or a lens edit. */
function latest(direction: 'undo' | 'redo') {
  let job: OperationJob | undefined;
  for (const item of getState().jobs) {
    if (!(direction === 'undo' ? item.undoable : item.redoable)) continue;
    if (!job || (item.historyOrder ?? 0) > (job.historyOrder ?? 0)) job = item;
  }
  const lens = direction === 'undo' ? lastLensUndo() : lastLensRedo();
  const jobTime = job ? (direction === 'undo' ? undoableTime(job.id) : redoableTime(job.id)) : 0;
  if (lens && (!job || lens.time >= jobTime)) return { lens };
  return job ? { job } : undefined;
}

/** The copies and moves that can stand still, or do. */
const pausable = () => getState().jobs.filter(canPause);

/** File operation history: recent jobs, Undo and Redo. */
export function historyCommands({ windowScope }: WindowScopes): CommandDefinition[] {
  const commands: CommandDefinition[] = [
    {
      id: 'forget-suggestions',
      label: 'Forget Learned Suggestions',
      group: 'Window',
      icon: 'close',
      aliases: ['clear suggestions', 'reset suggestions', 'suggested'],
      when: (context) =>
        windowScope(context) && Object.keys(getState().saved.ui.suggestionHistory ?? {}).length > 0,
      run: () => forgetSuggestions(),
    },
    {
      id: 'show-hidden-insights',
      label: 'Show Hidden Insights',
      group: 'Window',
      icon: 'eye',
      aliases: ['insights', 'dismissed insights', 'restore insights'],
      // it shows dismissed workspace offers again: the person's choice alone
      humanOnly: true,
      when: (context) =>
        windowScope(context) &&
        (Object.keys(getState().saved.ui.insightsDismissed ?? {}).length > 0 || hasHiddenOffers()),
      run: () => showHiddenInsights(),
    },
    {
      id: 'recent-operations',
      label: 'File Operations',
      group: 'Files',
      icon: 'copy',
      aliases: ['jobs', 'operations', 'progress', 'recent file operations', 'operation history'],
      when: windowScope,
      run: () => setOperationsOpen(!getState().operationsOpen, true),
    },
    {
      id: 'pause-operations',
      label: () =>
        pausable().some((job) => !job.paused) ? tr('Pause Copies') : tr('Resume Copies'),
      group: 'Files',
      icon: 'pause',
      aliases: ['pause copy', 'resume copy', 'hold transfer', 'continue transfer'],
      humanOnly: true,
      when: (context) => windowScope(context) && pausable().length > 0,
      run: async () => {
        const jobs = pausable();
        const paused = jobs.some((job) => !job.paused);
        setOperationsOpen(true);
        await Promise.all(jobs.map((job) => window.viewer.pauseJob(job.id, paused)));
      },
    },
    {
      id: 'undo-file',
      label: () => {
        const action = latest('undo');
        return action?.lens
          ? titleCase(tr('Undo {label}', { label: action.lens.label }))
          : tr('Undo File Operation');
      },
      group: 'Files',
      icon: 'left',
      shortcut: '⌘Z',
      when: (context) => windowScope(context) && !!latest('undo'),
      run: async () => {
        const action = latest('undo');
        if (action?.lens) await undoLens();
        else if (action?.job) await window.viewer.undo(action.job.id);
      },
    },
    {
      id: 'redo-file',
      label: () => {
        const action = latest('redo');
        return action?.lens
          ? titleCase(tr('Redo {label}', { label: action.lens.label }))
          : tr('Redo File Operation');
      },
      group: 'Files',
      icon: 'right',
      shortcut: '⇧⌘Z',
      when: (context) => windowScope(context) && !!latest('redo'),
      run: async () => {
        const action = latest('redo');
        if (action?.lens) await redoLens();
        else if (action?.job) await window.viewer.redo(action.job.id);
      },
    },
  ];
  return commands;
}
