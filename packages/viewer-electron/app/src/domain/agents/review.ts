import { tr, trMessage } from '@/domain/language/text';
import { plural } from '@/domain/plural';
import type { AgentProposal } from './requests';
import { needsNativeConfirmation } from './requests';
import { sharedClientID } from './clients';

export const createTaskLabel = 'Create Task';

/** Names the client or Chat that submitted a proposal. */
export function proposalRequester(
  proposal: Pick<AgentProposal, 'clientID' | 'clientName'>,
): string {
  if (proposal.clientName?.trim()) return proposal.clientName.trim();
  if (proposal.clientID?.startsWith('chat:')) return 'Chat';
  if (proposal.clientID === sharedClientID) return tr('Shared agent connection');
  return tr('An agent');
}

/** The button that approves a proposal in Viewer's review. */
export function reviewButton(proposal: AgentProposal): string {
  switch (proposal.kind) {
    case 'command':
      return proposal.removal === 'trash' ? tr('Move to Trash') : tr('Run Action');
    case 'configuration':
      return tr('Apply Changes');
    case 'speech':
      return proposal.speech?.kind === 'use'
        ? tr('Choose Model')
        : proposal.speech?.kind === 'import'
          ? tr('Import Model')
          : tr('Download Model');
    case 'task-workflow':
      return tr(createTaskLabel);
    case 'transform':
      return tr('Export');
    case 'navigation':
      return trMessage(proposal.title);
    case 'terminal-write':
      return tr('Run Action');
  }
}

/** What approving this proposal does, for its kind and target. */
function effect(proposal: AgentProposal): string {
  const selected = proposal.target?.selection.length ?? 0;
  switch (proposal.kind) {
    case 'command': {
      if (proposal.removal === 'trash')
        return selected === 1
          ? tr('Then this item goes to the system Trash, where you can restore it.')
          : tr('Then these {items} go to the system Trash, where you can restore them.', {
              items: plural(selected, 'item'),
            });
      const title = trMessage(proposal.title);
      if (!proposal.target) return tr('Then “{title}” runs.', { title });
      if (!selected) return tr('Then “{title}” runs in this folder.', { title });
      return selected === 1
        ? tr('Then “{title}” runs on the selected item.', { title })
        : tr('Then “{title}” runs on the {items}.', {
            title,
            items: plural(selected, 'selected item'),
          });
    }
    case 'configuration': {
      const changes = proposal.patches?.length ?? 0;
      return changes === 1
        ? tr('Then this change is saved to your configuration.')
        : tr('Then these {changes} are saved to your configuration.', {
            changes: plural(changes, 'change'),
          });
    }
    case 'speech':
      return proposal.speech?.kind === 'use'
        ? tr('Then Viewer uses this model for speech input.')
        : proposal.speech?.kind === 'import'
          ? tr('Then Viewer imports the model file.')
          : tr('Then the download starts.');
    case 'task-workflow':
      return proposal.taskSetup
        ? tr('Then Viewer creates the worktree at {destination} and its task area.', {
            destination: proposal.taskSetup.destination,
          })
        : tr('Then Viewer creates the worktree and its task area.');
    case 'transform':
      return proposal.transform
        ? tr(
            'Export saves {name} as a new file in {destination}. The sources and existing files are kept.',
            { name: proposal.transform.name, destination: proposal.transform.destination },
          )
        : tr('Export saves a new file. The sources and existing files are kept.');
    case 'navigation':
      return tr('{title} changes only what Viewer shows. No files change.', {
        title: trMessage(proposal.title),
      });
    case 'terminal-write':
      return tr('Agents cannot type into terminals, so this request cannot run.');
  }
}

/** The review's closing note. It names the system dialog only for a proposal that gets one. */
export function reviewNote(proposal: AgentProposal): string {
  const does = effect(proposal);
  if (needsNativeConfirmation(proposal))
    return (
      tr('After {button}, a system dialog asks once more.', { button: reviewButton(proposal) }) +
      ' ' +
      does
    );
  if (proposal.kind === 'terminal-write') return does;
  return (
    does +
    ' ' +
    (proposal.kind === 'transform'
      ? tr('No system dialog follows: this review is the approval.')
      : tr('No system dialog follows.'))
  );
}
