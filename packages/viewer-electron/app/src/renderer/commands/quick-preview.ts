import { getState, quickPreview, report } from '@/renderer/state/store';
import { quickPreviewSource } from './registry';
import type { CommandRegistry, CommandRequest, ResolvedCommand } from './registry';

/**
 * QUICK PREVIEW'S COMMANDS. ⌘K, its "…" and its keys work on the file it shows: the preview's own
 * commands, such as Rotate Left, and every command of a file, as if it alone were selected.
 */

/** What a request made over Quick Preview asks for; undefined while it shows no single file. */
export function quickPreviewRequest(registry: CommandRegistry): CommandRequest | undefined {
  const session = getState().quickPreview;
  const subject = session && registry.quickSubject();
  if (!subject) return undefined;
  const paneID = session.paneID ?? getState().activePane;
  return {
    paneID,
    scope: 'window',
    quick: true,
    context: {
      ...registry.context(paneID),
      workspaceID: session.workspaceID,
      paneID,
      selection: [subject],
      directory: subject.parent,
    },
  };
}

/** Commands that leave nothing to see behind it: a setting, a copy to the clipboard, or a folder's
 * size, which its card shows. */
const quiet = (command: ResolvedCommand) =>
  !!command.setting ||
  ['copy', 'copy-path', 'copy-server-path', 'calculate-size'].includes(command.id);

/**
 * Runs a command chosen over Quick Preview. Its own leave it open, and so do quiet ones; any other
 * works in the window behind it, so Quick Preview closes first.
 */
export function runOverQuickPreview(registry: CommandRegistry, command: ResolvedCommand): void {
  if (command.source === quickPreviewSource || quiet(command)) {
    void registry.run(command).catch(report);
    return;
  }
  quickPreview(null);
  requestAnimationFrame(() => void registry.run(command).catch(report));
}

/** Opens what Quick Preview shows in the plane it came from, as a double-click there does. */
export function openPreviewed(registry: CommandRegistry): void {
  const request = quickPreviewRequest(registry);
  const [command] = request ? registry.list({ ...request, ids: ['open-selection'] }) : [];
  if (command) runOverQuickPreview(registry, command);
}
