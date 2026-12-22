import { tr } from '@/domain/language/text';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useCommands, useCommandRevision } from '@/renderer/commands/context';
import { ContextMenuResults } from './ContextMenuResults';
import { type CommandRequest, type ResolvedCommand } from '@/renderer/commands/registry';
import { report, useViewer } from '@/renderer/state/store';
import { layerContainer, useAnchoredLayer } from './Popover';
import { suggestionsFor } from '@/renderer/commands/suggestions';
import { toolFiles } from '@/renderer/commands/target';
import type { HeaderLead } from '@/renderer/workspace/header-overflow';
import { recentWorkspaceIDs } from '@/domain/workspaces/catalog';

/** Outside transformed planes, with a fixed target and keyboard-first search. */
export function ContextMenu({
  position,
  request,
  onClose,
  onRun,
  label = tr('Actions'),
  anchor,
  align,
  lead,
  workspaceSwitcher = false,
  choiceList = false,
  initialID,
}: {
  position: { x: number; y: number };
  request: CommandRequest;
  onClose(): void;
  /** Runs what was chosen in place of the registry, as over Quick Preview. */
  onRun?(command: ResolvedCommand): void;
  label?: string;
  anchor?: HTMLElement;
  /** Which of the menu's ends lines up with the anchor's: its start, unless told otherwise. */
  align?: 'start' | 'end';
  /** The commands of what the plane header could not show: first, in the header's order. */
  lead?: HeaderLead;
  workspaceSwitcher?: boolean;
  choiceList?: boolean;
  initialID?: string;
}) {
  const registry = useCommands();
  useCommandRevision();
  const recent = useViewer((state) => state.saved.ui.recentCommands);
  const saved = useViewer((state) => state.saved);
  const catalog = useViewer((state) => state.bootstrap.definitions);
  const closed = catalog?.definitions
    .filter(
      (item) =>
        item.remembered &&
        !item.hidden &&
        item.rootState !== 'missing' &&
        !saved.workspaces.some((space) => space.definition?.key === item.key),
    )
    .sort((a, b) => b.remembered!.at - a.remembered!.at)
    .slice(0, 3)
    .map((item) => 'defined:' + item.key);
  // The workspace menu has room for recent workspaces and the full action groups.
  const menu = useAnchoredLayer({
    anchor,
    align,
    point: position,
    fit: workspaceSwitcher ? 760 : 540,
    select: (root) => root.querySelector<HTMLElement>('.context-menu'),
    onClose,
  });
  const [container] = useState(() => layerContainer(anchor ?? document.activeElement));
  const select = (command: ResolvedCommand) => {
    onClose();
    // Commit closure/focus restoration before a handler opens a protected dialog.
    requestAnimationFrame(() => {
      if (onRun) onRun(command);
      else void registry.run(command).catch(report);
    });
  };
  const available = registry.list(request);
  // a view or column picker is already scoped; a file menu offers what fits its selection, and a
  // preview's what fits its file
  const suggested = request.ids
    ? []
    : suggestionsFor(
        available,
        toolFiles({
          selection: request.context?.selection ?? [],
          subject: request.context?.subject,
        }),
      );
  return createPortal(
    <div
      className="context-menu-layer"
      ref={menu.ref}
      style={
        { '--menu-left': `${position.x}px`, '--menu-top': `${position.y}px` } as React.CSSProperties
      }
      role="dialog"
      aria-label={label}
      data-plurid-overlay="context-menu"
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        menu.onKeyDown(event);
        if (event.key === 'Tab') onClose();
      }}
    >
      <ContextMenuResults
        commands={available}
        onSelect={select}
        onClose={onClose}
        recent={recent}
        focused={!!request.ids}
        choiceList={choiceList}
        initialID={initialID}
        listLabel={choiceList ? label : undefined}
        searchLabel={choiceList ? label : undefined}
        suggested={suggested}
        lead={lead}
        workspaceIDs={workspaceSwitcher ? recentWorkspaceIDs(saved) : undefined}
        closedDefinitionIDs={workspaceSwitcher ? closed : undefined}
      />
    </div>,
    container,
  );
}
