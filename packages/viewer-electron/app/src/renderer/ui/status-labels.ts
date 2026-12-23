import { tr } from '@/domain/language/text';
import type { OperationKind } from '@/domain/contracts';
import type { ExecutionCapability, ProposalStatus } from '@/domain/agents/requests';
import type { ChangePlanStatus } from '@/domain/operations/change-plan';
import type { JobStatus } from '@/domain/operations/jobs';
import type { IndexStatus } from '@/domain/services';
import type { AgentSession } from '@/domain/agents/sessions';

/** A lifecycle state Viewer shows: of a file operation, a reviewed plan, an agent's proposal, a
 * workflow, an index root or a running tool. */
export type ShownStatus =
  | JobStatus
  | ChangePlanStatus
  | ProposalStatus
  | IndexStatus['roots'][number]['status']
  | AgentSession['status']
  | 'paused'
  | 'pending'
  | 'waiting-review'
  | 'starting'
  | 'stopped';

// The state, kept apart from the Done button, whose word differs in other languages.
const doneLabel = tr('Done{state}', { state: '' });

// One word list for every screen, so a state reads the same in Tasks, Operations and Settings and
// no screen prints the stored value. US spelling, as macOS: Canceled.
const statusLabels: Readonly<Record<ShownStatus, string>> = {
  queued: tr('Waiting'),
  pending: tr('Waiting'),
  planning: tr('Preparing'),
  review: tr('Needs review'),
  'waiting-review': tr('Needs review'),
  applying: tr('Applying'),
  running: tr('Running'),
  starting: tr('Starting'),
  indexing: tr('Indexing'),
  limited: tr('Size limit reached'),
  collision: tr('Name in use'),
  paused: tr('Paused'),
  completed: doneLabel,
  ready: tr('Ready'),
  partial: tr('Partly done'),
  recovery: tr('Needs recovery'),
  rejected: tr('Rejected'),
  cancelled: tr('Canceled'),
  failed: tr('Failed'),
  stopped: tr('Stopped'),
  offline: tr('Offline'),
  // an external agent's own report of its session
  historical: tr('History'),
  unknown: tr('Unknown'),
  working: tr('Working'),
  waiting: tr('Waiting'),
  done: doneLabel,
};

/** A state as people read it: `queued` is "Waiting", `cancelled` is "Canceled". */
export function statusLabel(status: ShownStatus): string {
  return statusLabels[status];
}

/** A finished or running command, as people read its outcome: "Done", "Failed with exit code 127",
 * "Stopped". A run that exited 0 is done, whatever its process status says. */
export function processOutcome(run: {
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
  exitCode?: number;
}): string {
  if (run.status === 'running') return tr('Running');
  if (run.status === 'interrupted') return tr('Interrupted');
  if (run.status === 'cancelled') return tr('Stopped');
  if (run.exitCode === 0) return doneLabel;
  if (run.exitCode !== undefined)
    return tr('Failed with exit code {exitCode}', { exitCode: run.exitCode });
  return run.status === 'failed' ? tr('Failed to finish') : doneLabel;
}

const operationLabels: Readonly<Record<OperationKind, string>> = {
  copy: tr('Copy'),
  move: tr('Move'),
  transfer: tr('Transfer'),
  duplicate: tr('Duplicate'),
  alias: tr('Make Alias'),
  rename: tr('Rename'),
  mkdir: tr('New Folder'),
  mkfile: tr('New File'),
  trash: tr('Move to Trash'),
  compress: tr('Compress'),
  'archive-add': tr('Add to Archive'),
  extract: tr('Extract'),
  convert: tr('Quick Action'),
  'disk-image': tr('New Disk Image'),
  'admin-copy': tr('Copy as Administrator'),
  rewrite: tr('Save'),
};

/** A file operation by its menu name: `mkdir` is "New Folder". */
export function operationLabel(kind: OperationKind): string {
  return operationLabels[kind];
}

const capabilityLabels: Readonly<Record<ExecutionCapability, string>> = {
  execute: tr('Run programs'),
  'terminal-read': tr('Read terminal output'),
  'terminal-write': tr('Type into terminals'),
};

/** What an execution grant lets an agent do, in words: `terminal-read` is "Read terminal output". */
export function capabilityLabel(capability: ExecutionCapability): string {
  return capabilityLabels[capability];
}
