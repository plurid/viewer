import { useCallback, useContext, useRef, useState } from 'react';
import { CommandsContext, useCommandRevision } from '../commands/context';
import { isPreviewCommand, quickPreviewSource } from '../commands/registry';
import type { CommandRegistry, CommandRequest } from '../commands/registry';
import { quickPreviewRequest, runOverQuickPreview } from '../commands/quick-preview';
import { headerMenu, useHeaderOverflow } from '../workspace/header-overflow';
import { ContextMenu } from '../ui/ContextMenu';
import { IconButton } from '../ui/primitives';
import { setPreviewControlsSlot } from './controls';

/** What "…" offers for the file itself, beside its preview's own commands, where they apply. */
const fileTools = ['extract', 'optimize-files', 'image-tools', 'pdf-tools', 'edit-media', 'info'];
/** What it offers for a folder. */
const folderTools = ['open-selection', 'calculate-size', 'compress', 'optimize-files', 'info'];

/**
 * QUICK PREVIEW'S TOOLS, at the end of its title bar: the format's main ones, and "…" with every
 * other command of its preview and the tools for its file. ⌘K finds the same, and all the rest.
 */
export function QuickPreviewTools() {
  // a preview shown outside a window's commands, as in a test, has none to offer
  const registry = useContext(CommandsContext);
  return registry ? <Tools registry={registry} /> : null;
}

function Tools({ registry }: { registry: CommandRegistry }) {
  useCommandRevision();
  const [menu, setMenu] = useState<{ anchor: HTMLElement; request: CommandRequest }>();
  // the dialog's own title bar, measured as a plane's header is
  const header = useRef<HTMLElement | null>(null);
  useHeaderOverflow(header);
  const slot = useCallback((element: HTMLDivElement | null) => {
    header.current = element?.closest('header') ?? null;
    setPreviewControlsSlot(quickPreviewSource, element);
  }, []);
  const request = quickPreviewRequest(registry);
  const open = (anchor: HTMLElement) => {
    if (!request || menu) {
      setMenu(undefined);
      return;
    }
    const own = registry.list(request).filter(isPreviewCommand);
    const folder = !!request.context?.selection?.[0]?.directory;
    setMenu({
      anchor,
      request: {
        ...request,
        ids: [...own.map((command) => command.id), ...(folder ? folderTools : fileTools)],
      },
    });
  };
  return (
    <>
      <div className="plane-module-controls quick-preview-tools" ref={slot} />
      <IconButton
        {...headerMenu}
        icon="more"
        label="More actions"
        aria-haspopup="dialog"
        aria-expanded={!!menu}
        disabled={!request}
        onClick={(event) => open(event.currentTarget)}
      />
      {menu && (
        <ContextMenu
          label="Preview actions"
          position={{ x: 0, y: 0 }}
          anchor={menu.anchor}
          align="end"
          request={menu.request}
          onRun={(command) => runOverQuickPreview(registry, command)}
          onClose={() => setMenu(undefined)}
        />
      )}
    </>
  );
}
