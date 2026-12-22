import { pairCommands } from './window-commands/pair';
import { comparisonCommands } from './window-commands/comparison';
import { gitCommands } from '@/renderer/git/commands';
import { journalCommands } from '@/renderer/journal/commands';
import { overviewCommands } from '@/renderer/overview/commands';
import { helpWindowCommands } from '@/renderer/help/commands';
import { liveInputWindowCommands } from '@/renderer/live-input/commands';
import { actionCommands } from '@/renderer/actions/commands';
import { serverWindowCommands } from '@/renderer/remote/saved-server-commands';
import type { CommandDefinition } from './registry';
import { toolsCommands } from './window-commands/tools';
import { navigationCommands } from './window-commands/navigation';
import { workspacesCommands } from './window-commands/workspaces';
import { historyCommands } from './window-commands/history';
import { arrangementCommands } from './window-commands/arrangement';
import { planeLayoutCommands } from './window-commands/plane-layout';
import { previewsCommands } from './window-commands/previews';
import { textCommands } from './window-commands/text';
import { sidebarCommands } from './window-commands/sidebar';
import { catalogCommands } from './window-commands/catalog';
import { settingsCommands } from './window-commands/settings';
import { keysCommands } from './window-commands/keys';
import { viewsCommands } from './window-commands/views';
import { tourCommands } from './window-commands/tours';
import { tilingCommands } from './window-commands/tiling';
import { templateCommands } from './window-commands/templates';
import { explodeCommands } from './window-commands/explode';
import { profileCommands } from './window-commands/profiles';
import { windowScopes, type WindowActions } from './window-commands/scope';

export type { WindowActions };
/** Window commands in a stable order: menus list each group's commands in this order and
 * the palette breaks ranking ties by it. */
export function windowCommands(actions: WindowActions): CommandDefinition[] {
  const scopes = windowScopes(actions);
  return [
    ...journalCommands(scopes),
    ...overviewCommands(scopes),
    ...toolsCommands(scopes),
    ...helpWindowCommands(scopes),
    ...liveInputWindowCommands(scopes),
    ...navigationCommands(scopes),
    ...workspacesCommands(scopes),
    ...historyCommands(scopes),
    ...arrangementCommands(scopes),
    ...planeLayoutCommands(scopes),
    ...previewsCommands(scopes),
    ...textCommands(scopes),
    ...sidebarCommands(scopes),
    ...serverWindowCommands(),
    ...catalogCommands(scopes),
    ...keysCommands(scopes),
    ...viewsCommands(scopes),
    ...tourCommands(scopes),
    ...tilingCommands(scopes),
    ...pairCommands(scopes),
    ...comparisonCommands(scopes),
    ...gitCommands(scopes, {
      start: (kind, target) => actions.workspace.newGitAction(target, { kind }),
      commit: (target) => actions.gitCommit(target),
      worktrees: (target) => actions.gitWorktrees(target),
    }),
    ...templateCommands(scopes),
    ...explodeCommands(scopes),
    ...profileCommands(scopes),
    ...settingsCommands(scopes),
    ...actionCommands(),
  ];
}
