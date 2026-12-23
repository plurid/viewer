import { useEffect } from 'react';
import type { RefObject } from 'react';
import type { windowCommandInvoke } from '@/renderer/commands/invoke';
import { editable } from '@/renderer/commands/editing';
import type {
  CommandContext,
  CommandRegistry,
  ResolvedCommand,
} from '@/renderer/commands/registry';
import { explorerCommandIDs, windowKeyCommand } from '@/renderer/explorer/input';
import { routeFileKeyboard } from '@/renderer/explorer/selection';
import { getState, previewSelection, report } from '@/renderer/state/store';
import { overlayOpen } from '@/renderer/ui/modal';
import type { SpatialTool } from '@/renderer/workspace/context';

/** Runs a command where it belongs in the window. */
export type WindowInvoke = ReturnType<typeof windowCommandInvoke>;

/** Space, pressed alone where nothing else answers it: Quick Preview's key. */
function opensQuickPreview(event: KeyboardEvent): boolean {
  return (
    event.key === ' ' &&
    !event.repeat &&
    !event.isComposing &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !editable(event.target) &&
    !(event.target as Element).closest(
      'button, [role="button"], select, video, audio, .preview-host',
    ) &&
    !overlayOpen()
  );
}

/** The keymap's keys, taken at the window before the focused part sees them. */
export function useWindowKeys({
  registry,
  windowContext,
  tool,
  spatialTool,
  invoke,
  previewCommand,
}: {
  registry: CommandRegistry;
  windowContext(): CommandContext;
  tool: SpatialTool;
  spatialTool(value: SpatialTool): void;
  invoke: RefObject<WindowInvoke>;
  previewCommand: RefObject<(ids: readonly string[]) => ResolvedCommand | undefined>;
}): void {
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      // Quick Preview's own keys are its own (`QuickPreview`), answered after the focus has had them.
      if (opensQuickPreview(event)) {
        const context = registry.context(getState().activePane) || windowContext();
        if (context.selection.length) {
          event.preventDefault();
          event.stopPropagation();
          previewSelection(context.selection, {
            paneID: context.paneID,
            workspaceID: context.workspaceID,
          });
          return;
        }
      }
      if (event.key === 'Escape' && tool && !overlayOpen()) {
        spatialTool(null);
        event.preventDefault();
      }
      const command = windowKeyCommand(event, getState().settings.settings, previewCommand.current);
      if (!command) return;
      if (typeof command === 'object') {
        event.preventDefault();
        event.stopPropagation();
        void registry.run(command, false).catch(report);
        return;
      }
      if (
        (event.target as Element).closest('.terminal-plane') &&
        !['palette', 'settings'].includes(command)
      )
        return;
      // inside a text editor, its file's commands still work: ⌘S, ⇧⌘S, ⌘T
      const textCommands = (event.target as Element).closest?.('.text-editor')
        ? ['save-file', 'save-file-as', 'new-scratch-plane']
        : [];
      if (editable(event.target) && !['palette', 'settings', ...textCommands].includes(command))
        return;
      if (explorerCommandIDs.has(command)) {
        if (!overlayOpen()) routeFileKeyboard(getState().activePane, event);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      void invoke.current(command).catch(report);
    };
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  }, [tool, registry, spatialTool, windowContext, invoke, previewCommand]);
}
