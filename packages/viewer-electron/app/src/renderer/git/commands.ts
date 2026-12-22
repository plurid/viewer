import { tr } from '@/domain/language/text';
import type { CapturedTarget } from '@/domain/automation/actions';
import { pathText } from '@/domain/files/path-label';
import type { GitActionKind } from '@/domain/comparison/git-actions';
import type { CommandContext, CommandDefinition } from '@/renderer/commands/registry';
import type { WindowScopes } from '@/renderer/commands/window-commands/scope';
import { captureTarget } from '@/renderer/commands/target';

export interface GitCommandActions {
  start(kind: Exclude<GitActionKind, 'commit'>, target: CapturedTarget): void | Promise<void>;
  commit(target: CapturedTarget): void | Promise<void>;
  worktrees?(target: CapturedTarget): void;
}

/** Explicit human commands are independent of optional background Git status. */
export function gitCommands(
  { actions, state, space, paneScope }: WindowScopes,
  commands: GitCommandActions,
): CommandDefinition[] {
  const folderScope = (context: CommandContext) =>
    state.bootstrap.gitActionsAvailable !== false &&
    paneScope(context) &&
    context.workspaceID === space.id &&
    ['window', 'folder', 'files'].includes(context.scope) &&
    !!context.directory &&
    space.panes.some((pane) => pane.id === context.paneID && pane.type === 'folder');
  const selectedScope = (context: CommandContext) =>
    folderScope(context) &&
    context.selection.length > 0 &&
    context.selection.every((entry) => !entry.error && entry.kind !== 'other');
  const run = async (kind: GitActionKind, context: CommandContext) => {
    const available = kind === 'stage-selected' ? selectedScope(context) : folderScope(context);
    if (!available)
      throw new Error(
        kind === 'stage-selected'
          ? tr('Select files or folders to stage.')
          : tr('Choose an open folder for this Git action.'),
      );
    const target = captureTarget(context, actions.workspace);
    if (kind === 'commit') await commands.commit(target);
    else await commands.start(kind, target);
  };
  const repository = (context: CommandContext) =>
    tr('Repository containing the current folder: {pathText}', {
      pathText: pathText(context.directory ?? '', state.bootstrap.home),
    });

  return [
    {
      id: 'git-action.status',
      label: 'Git Status',
      group: 'Git',
      icon: 'list',
      aliases: ['git status', 'working tree', 'repository changes'],
      detail: repository,
      when: folderScope,
      run: (context) => run('status', context),
    },
    {
      id: 'git-action.log',
      label: 'Git History',
      group: 'Git',
      icon: 'clock',
      aliases: ['git log', 'commit history', 'repository history'],
      detail: repository,
      when: folderScope,
      run: (context) => run('log', context),
    },
    {
      id: 'git-action.stage-selected',
      label: 'Stage Selection',
      group: 'Git',
      icon: 'plus',
      aliases: ['git add', 'stage selected files', 'stage selected folders'],
      detail: (context) =>
        tr('Stage the selected paths. {repository}', { repository: repository(context) }),
      when: selectedScope,
      run: (context) => run('stage-selected', context),
    },
    {
      id: 'git-action.stage-all',
      label: 'Stage All Changes in Repository',
      group: 'Git',
      icon: 'plus',
      aliases: ['git add --all', 'git add -A', 'stage all'],
      detail: (context) =>
        tr('Include additions, modifications and deletions. {repository}', {
          repository: repository(context),
        }),
      when: folderScope,
      run: (context) => run('stage-all', context),
    },
    {
      id: 'git-action.commit',
      label: 'Commit Staged Changes…',
      group: 'Git',
      icon: 'check',
      aliases: ['git commit', 'commit message', 'commit staged'],
      detail: (context) =>
        tr('Commit only changes already staged. {repository}', { repository: repository(context) }),
      when: folderScope,
      run: (context) => run('commit', context),
    },
    {
      id: 'git-action.pull',
      label: 'Pull (Fast-Forward Only)',
      group: 'Git',
      icon: 'down',
      aliases: ['git pull', 'git pull --ff-only', 'fetch upstream changes'],
      detail: (context) =>
        tr('Pull from the configured upstream. {repository}', { repository: repository(context) }),
      when: folderScope,
      run: (context) => run('pull', context),
    },
    {
      id: 'git-action.push',
      label: 'Push to Upstream',
      group: 'Git',
      icon: 'up',
      aliases: ['git push', 'push commits', 'push branch'],
      detail: repository,
      when: folderScope,
      run: (context) => run('push', context),
    },
    {
      id: 'git-worktrees',
      label: 'Open Worktree…',
      group: 'Git',
      icon: 'folder',
      aliases: ['branches', 'git worktrees', 'checkouts', 'open branch'],
      detail: repository,
      when: (context) => folderScope(context) && !!commands.worktrees,
      run: (context) => {
        if (!folderScope(context) || !commands.worktrees)
          throw new Error(tr('Choose an open folder in a Git repository.'));
        commands.worktrees(captureTarget(context, actions.workspace));
      },
    },
  ];
}
