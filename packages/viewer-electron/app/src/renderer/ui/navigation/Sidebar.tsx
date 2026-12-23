import { alongReading, readingKey } from '@/renderer/ui/reading-direction';
import { tr } from '@/domain/language/text';
import { useId, useRef, useState, type DragEvent } from 'react';
import type { SidebarSection } from '@/domain/contracts';
import { trashLocation } from '@/domain/files/trash';
import {
  reorder,
  sidebarSections,
  sidebarSectionTitles,
  wholeSidebarOrder,
} from '@/domain/preferences/ui';
import {
  displayedSidebarLocations,
  moveSidebarLocation,
} from '@/domain/preferences/sidebar-locations';
import {
  activeWorkspace,
  addFavorite,
  changePreferences,
  getState,
  report,
  setActivePane,
  updatePane,
  useViewer,
} from '@/renderer/state/store';
import { useWorkspace } from '@/renderer/workspace/context';
import { ContextMenu } from '@/renderer/ui/ContextMenu';
import type { IconName } from '@/renderer/ui/Icon';
import { Icon } from '@/renderer/ui/Icon';
import type { CommandRequest } from '@/renderer/commands/registry';
import { measureLocalX, type Point } from '@/renderer/ui/projectedResize';
import { baseName, parentPath } from '@/domain/workspaces/planes';
import { effectiveWindowUI } from '@/renderer/state/effective-ui';
import { changeSetting } from '@/renderer/commands/window-commands/settings';
import { sendWindowEvent } from '@/renderer/app/window-events';
import { SharedMark } from '@/renderer/explorer/NetworkSharing';
import { clearRecentFiles, openRecentFile } from '@/renderer/state/recent-files';
import { recentFileFamily, sidebarRecentFiles } from '@/domain/files/recent-files';
import { clearRecentFolders } from '@/renderer/state/places';
import { ServersGroup } from '@/renderer/remote/ServersGroup';
import { serverRowCommandIDs } from '@/renderer/remote/saved-server-commands';

export const SIDEBAR_DRAG = 'application/x-viewer-sidebar';
const SHORTCUT_DRAG = 'application/x-viewer-shortcuts';
const SIDEBAR_DRAG_KIND = 'application/x-viewer-sidebar-';
type SidebarDrag = { section: SidebarSection; path?: string };
type SidebarDrop = {
  kind: 'section' | 'item';
  section: SidebarSection;
  row?: string;
  edge: 'before' | 'after';
  before?: string;
  beforeSection?: SidebarSection;
  effect: 'link' | 'move';
};
function readSidebarDrag(data: string): SidebarDrag | null {
  try {
    const value: unknown = JSON.parse(data);
    if (!value || typeof value !== 'object') return null;
    const drag = value as Record<string, unknown>;
    if (
      !sidebarSections.includes(drag.section as SidebarSection) ||
      (drag.path !== undefined && typeof drag.path !== 'string')
    )
      return null;
    return { section: drag.section as SidebarSection, path: drag.path as string | undefined };
  } catch {
    return null;
  }
}
export function Sidebar({ paneID }: { paneID?: string }) {
  // what this sidebar shows, rather than all saved state: each files plane has one
  const favorites = useViewer((state) => state.saved.favorites);
  const recents = useViewer((state) => state.saved.recents);
  const recentFiles = useViewer((state) => state.saved.recentFiles);
  const recovery = useViewer((state) => state.folderRecovery);
  const hasFolderHistory = useViewer((state) => Object.keys(state.saved.visits ?? {}).length > 0);
  const bootstrap = useViewer((state) => state.bootstrap);
  const workspaceID = useViewer((state) => activeWorkspace(state).id);
  const owner = useViewer((state) =>
    activeWorkspace(state).panes.find((pane) => pane.id === (paneID || state.activePane)),
  );
  const workspace = useWorkspace();
  const sidebar = useViewer(effectiveWindowUI).sidebar;
  const layout = paneID
    ? owner?.type === 'folder'
      ? (owner.sidebar ?? { visible: true, width: 210 })
      : { visible: false, width: 210 }
    : sidebar;
  const [menu, setMenu] = useState<{ x: number; y: number; request: CommandRequest } | null>(null);
  const [drop, setDrop] = useState<SidebarDrop | null>(null);
  const listID = useId();
  const element = useRef<HTMLElement>(null);
  const resizing = useRef<{
    x: number;
    width: number;
    latest?: number;
    localX: (point: Point) => number | undefined;
  } | null>(null);
  const current = owner?.path;
  const target = { paneID, workspaceID };
  function resize(width: number) {
    width = Math.max(160, Math.min(360, Math.round(width)));
    if (paneID) {
      if (activeWorkspace().id === workspaceID)
        updatePane(paneID, { sidebar: { visible: layout.visible, width } });
    } else changePreferences((ui) => ({ ...ui, sidebar: { ...ui.sidebar, width } }));
  }
  const order = displayedSidebarLocations(sidebar, bootstrap.locations);
  const locations = [
    ...order.flatMap((path) => bootstrap.locations.find((item) => item.path === path) ?? []),
    ...bootstrap.locations.filter((item) => item.path === trashLocation),
  ].filter((item) => !sidebar.hidden.includes(item.path));
  const shownName = (item: { path: string; name: string }) =>
    sidebar.labels[item.path] || item.name;
  const sectionOrder = wholeSidebarOrder(sidebar.order);
  const groups = {
    locations,
    favorites,
    recents: recents.slice(0, 8).map((path) => ({ path, name: baseName(path) })),
    files: (recentFiles ?? [])
      .slice(0, sidebarRecentFiles)
      .map((path) => ({ path, name: baseName(path) })),
  };
  function context(
    section: SidebarSection,
    event: React.MouseEvent,
    item?: { path: string; name: string },
  ) {
    event.preventDefault();
    event.stopPropagation();
    setMenu({
      x: event.clientX,
      y: event.clientY,
      request: {
        sources: ['window'],
        scope: 'sidebar',
        context: { ...target, sidebar: { section, ...item }, selection: [] },
      },
    });
  }
  function serverMenu(event: React.MouseEvent, server: string) {
    event.preventDefault();
    event.stopPropagation();
    setMenu({
      x: event.clientX,
      y: event.clientY,
      request: {
        sources: ['window'],
        scope: 'sidebar',
        ids: serverRowCommandIDs,
        context: { ...target, server, sidebar: undefined, selection: [] },
      },
    });
  }
  function drag(event: DragEvent, section: SidebarSection, path?: string) {
    event.stopPropagation();
    event.dataTransfer.setData(SIDEBAR_DRAG, JSON.stringify({ section, path }));
    // Browsers hide payloads during dragover, but expose types for accurate drop feedback.
    event.dataTransfer.setData(SIDEBAR_DRAG_KIND + (path ? section : 'section'), '');
    event.dataTransfer.effectAllowed = 'linkMove';
  }
  function destination(
    event: DragEvent,
    section: SidebarSection,
    row?: string,
  ): SidebarDrop | null {
    const types = Array.from(event.dataTransfer.types);
    const source = readSidebarDrag(event.dataTransfer.getData(SIDEBAR_DRAG));
    const sectionDrag = types.includes(SIDEBAR_DRAG_KIND + 'section') || (source && !source.path);
    if (sectionDrag) {
      const group = event.currentTarget.closest('.sidebar-group')!;
      const box = group.getBoundingClientRect();
      const after = box.height > 0 && event.clientY >= box.top + box.height / 2;
      return {
        kind: 'section',
        section,
        edge: after ? 'after' : 'before',
        effect: 'move',
        beforeSection: after ? sectionOrder[sectionOrder.indexOf(section) + 1] : section,
      };
    }
    const sourceSection =
      source?.section ?? sidebarSections.find((name) => types.includes(SIDEBAR_DRAG_KIND + name));
    if (
      section === 'locations'
        ? sourceSection !== 'locations'
        : section !== 'favorites' ||
          sourceSection === 'files' ||
          !(sourceSection || types.includes(SHORTCUT_DRAG) || types.includes('Files'))
    )
      return null;
    const box = event.currentTarget.getBoundingClientRect();
    const after =
      row !== trashLocation && box.height > 0 && event.clientY >= box.top + box.height / 2;
    const items = groups[section];
    const before = row
      ? after
        ? items[items.findIndex((item) => item.path === row) + 1]?.path
        : row
      : section === 'locations'
        ? trashLocation
        : undefined;
    // A group-level Locations drop inserts before pinned Trash. Mark that same boundary.
    const endRow =
      !row && section === 'locations' && !sidebar.collapsed.includes(section)
        ? items.at(-1)?.path
        : undefined;
    return {
      kind: 'item',
      section,
      row: row ?? endRow,
      before,
      edge: row ? (after ? 'after' : 'before') : endRow === trashLocation ? 'before' : 'after',
      effect: section === 'favorites' && sourceSection !== 'favorites' ? 'link' : 'move',
    };
  }
  function dragOver(event: DragEvent, section: SidebarSection, row?: string) {
    const next = destination(event, section, row);
    event.stopPropagation();
    setDrop((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
    if (!next) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = next.effect;
  }
  async function finishDrop(event: DragEvent, section: SidebarSection, row?: string) {
    event.preventDefault();
    event.stopPropagation();
    const target = destination(event, section, row);
    setDrop(null);
    if (!target) return;
    const { before } = target;
    const dragged = readSidebarDrag(event.dataTransfer.getData(SIDEBAR_DRAG));
    if (dragged && !dragged.path) {
      changePreferences((ui) => ({
        ...ui,
        sidebar: {
          ...ui.sidebar,
          order: reorder(
            wholeSidebarOrder(ui.sidebar.order),
            dragged.section,
            target.beforeSection,
          ),
        },
      }));
      return;
    }
    if (section === 'locations' && dragged?.section === 'locations' && dragged.path) {
      const state = getState();
      const current = effectiveWindowUI(state).sidebar;
      const next = moveSidebarLocation(current, state.bootstrap.locations, dragged.path, before);
      if (next) await changeSetting('ui.sidebar.locations', next);
      return;
    }
    if (section !== 'favorites') return;
    if (dragged?.path) {
      const item = groups[dragged.section].find((item) => item.path === dragged.path);
      if (item) addFavorite(item.path, item.name, before);
      return;
    }
    try {
      if (event.dataTransfer.types.includes('Files')) {
        const paths = await window.viewer.fileDropPaths(Array.from(event.dataTransfer.files));
        for (const path of paths) {
          const entry = await window.viewer.stat(path);
          if (entry.directory) addFavorite(entry.path, entry.name, before);
        }
        return;
      }
      const shortcuts: unknown = JSON.parse(event.dataTransfer.getData(SHORTCUT_DRAG));
      if (!Array.isArray(shortcuts) || shortcuts.length > 200) return;
      for (const shortcut of shortcuts) {
        if (!shortcut || typeof shortcut.path !== 'string') continue;
        const entry = await window.viewer.stat(shortcut.path);
        if (entry.directory) addFavorite(entry.path, entry.name, before);
      }
    } catch (error) {
      report(error);
    }
  }
  if (!layout.visible) return null;
  // an empty list of files says nothing a new sidebar needs
  const shownSections = sectionOrder.filter(
    (section) => section !== 'files' || groups.files.length > 0,
  );
  return (
    <aside
      className="location-sidebar"
      ref={element}
      // not "Locations": that names its first section
      aria-label={paneID ? tr('Plane navigation') : tr('Sidebar')}
      style={{ width: paneID ? `min(${layout.width}px, 50%)` : layout.width }}
      onFocus={() => {
        if (paneID) setActivePane(paneID);
      }}
      onPointerDown={() => {
        if (paneID) setActivePane(paneID);
      }}
      onDragEnd={() => setDrop(null)}
    >
      <div className="sidebar-scroll">
        {shownSections.map((section) => (
          <section
            key={section}
            aria-label={sidebarSectionTitles[section]}
            className={`sidebar-group ${drop?.section === section && !drop.row ? `sidebar-drop-${drop.edge}` : ''}`}
            onDragOver={(event) => dragOver(event, section)}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node)) setDrop(null);
            }}
            onDrop={(event) => {
              void finishDrop(event, section).catch(report);
            }}
          >
            <div className="sidebar-section-header">
              <button
                className="sidebar-section-title"
                draggable
                onDragStart={(event) => drag(event, section)}
                aria-expanded={!sidebar.collapsed.includes(section)}
                aria-controls={
                  sidebar.collapsed.includes(section) ? undefined : `${listID}-${section}`
                }
                onContextMenu={(event) => context(section, event)}
                onClick={() =>
                  changePreferences((ui) => ({
                    ...ui,
                    sidebar: {
                      ...ui.sidebar,
                      collapsed: ui.sidebar.collapsed.includes(section)
                        ? ui.sidebar.collapsed.filter((item) => item !== section)
                        : [...ui.sidebar.collapsed, section],
                    },
                  }))
                }
              >
                <Icon name={sidebar.collapsed.includes(section) ? 'right' : 'down'} size={12} />
                <span className="sidebar-section-name">{sidebarSectionTitles[section]}</span>
              </button>
              {section === 'recents' &&
                // a folded section shows only its title: Clear acts on a list the person cannot see
                !sidebar.collapsed.includes(section) &&
                (recents.length > 0 || hasFolderHistory || recovery) && (
                  <button
                    type="button"
                    className="sidebar-clear-recent"
                    aria-label={tr('Clear Recent Folders')}
                    disabled={!recents.length && !hasFolderHistory}
                    onClick={(event) => {
                      const heading =
                        event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(
                          '.sidebar-section-title',
                        );
                      clearRecentFolders();
                      heading?.focus();
                    }}
                  >
                    {tr('Clear')}
                  </button>
                )}
              {section === 'files' && !sidebar.collapsed.includes(section) && (
                <button
                  type="button"
                  className="sidebar-clear-recent"
                  aria-label={tr('Clear Recent Files')}
                  onClick={clearRecentFiles}
                >
                  {tr('Clear')}
                </button>
              )}
            </div>
            {!sidebar.collapsed.includes(section) && (
              <div id={`${listID}-${section}`}>
                {groups[section].map((item, _index, all) => (
                  <button
                    key={item.path}
                    data-location-path={item.path}
                    className={`location ${current === item.path ? 'selected' : ''} ${drop?.section === section && drop.row === item.path ? `sidebar-drop-${drop.edge}` : ''}`}
                    // the name says where it goes; two of one name say which folder each is in
                    title={
                      all.filter((other) => shownName(other) === shownName(item)).length > 1
                        ? tr('In “{value}”', {
                            value: baseName(parentPath(item.path)) || parentPath(item.path),
                          })
                        : undefined
                    }
                    draggable={item.path !== trashLocation && section !== 'files'}
                    onDragStart={(event) => drag(event, section, item.path)}
                    onDragEnd={() => setDrop(null)}
                    onContextMenu={(event) => {
                      if (item.path === trashLocation) {
                        event.preventDefault();
                        event.stopPropagation();
                        return;
                      }
                      context(section, event, {
                        ...item,
                        name: sidebar.labels[item.path] || item.name,
                      });
                    }}
                    onDragOver={(event) => dragOver(event, section, item.path)}
                    onDrop={(event) => {
                      void finishDrop(event, section, item.path).catch(report);
                    }}
                    onClick={(event) => {
                      if (item.path === '/Volumes' && bootstrap.platform === 'darwin') {
                        sendWindowEvent('viewer:volumes');
                        return;
                      }
                      if (section === 'files') {
                        void openRecentFile(workspace, item.path, {
                          ...target,
                          linked: event.altKey,
                        }).catch(report);
                        return;
                      }
                      void workspace
                        .openPath(item.path, { ...target, linked: event.altKey, directory: true })
                        .catch(report);
                    }}
                  >
                    <Icon
                      name={
                        section === 'files'
                          ? (recentFileFamily(item.name) as IconName)
                          : item.path === trashLocation
                            ? 'trash'
                            : item.name === 'Applications'
                              ? 'grid'
                              : section === 'recents'
                                ? 'clock'
                                : section === 'favorites'
                                  ? 'star'
                                  : item.path === bootstrap.home
                                    ? 'home'
                                    : item.name === 'Volumes' || item.name === 'Computer'
                                      ? 'disk'
                                      : 'folder'
                      }
                      size={16}
                    />
                    <span>
                      {sidebar.labels[item.path] ||
                        (section === 'locations' ? tr(item.name) : item.name)}
                    </span>
                    <SharedMark path={item.path} />
                  </button>
                ))}
                {section === 'favorites' && !favorites.length && (
                  <p className="sidebar-hint">{tr('Drag a folder here.')}</p>
                )}
              </div>
            )}
          </section>
        ))}
        <ServersGroup paneID={paneID} current={current} onMenu={serverMenu} />
      </div>
      <div
        className="sidebar-resizer"
        role="separator"
        aria-label={tr('Sidebar width')}
        aria-orientation="vertical"
        aria-valuenow={layout.width}
        aria-valuemin={160}
        aria-valuemax={360}
        tabIndex={0}
        onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          event.stopPropagation();
          const width =
            event.key === 'Home'
              ? 160
              : event.key === 'End'
                ? 360
                : layout.width + (readingKey(event.key) === 'ArrowRight' ? 10 : -10);
          resize(width);
        }}
        onPointerDown={(event) => {
          if (event.button !== 0 || !element.current) return;
          event.preventDefault();
          event.stopPropagation();
          if (paneID) setActivePane(paneID);
          event.currentTarget.focus({ preventScroll: true });
          const localX = paneID ? measureLocalX(element.current) : (point: Point) => point.x;
          const x = localX({ x: event.clientX, y: event.clientY });
          if (x === undefined) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          resizing.current = { x, width: element.current.offsetWidth, localX };
        }}
        onPointerMove={(event) => {
          const drag = resizing.current;
          if (!drag) return;
          event.stopPropagation();
          const x = drag.localX({ x: event.clientX, y: event.clientY });
          if (x !== undefined && element.current) {
            const width = Math.max(
              160,
              Math.min(360, Math.round(drag.width + alongReading(x - drag.x))),
            );
            drag.latest = width;
            element.current.style.width = paneID ? `min(${width}px, 50%)` : `${width}px`;
            event.currentTarget.setAttribute('aria-valuenow', String(width));
          }
        }}
        onPointerUp={() => {
          const width = resizing.current?.latest;
          resizing.current = null;
          if (width !== undefined) resize(width);
        }}
        onPointerCancel={() => {
          if (element.current)
            element.current.style.width = paneID
              ? `min(${layout.width}px, 50%)`
              : `${layout.width}px`;
          resizing.current = null;
        }}
      />
      {menu && (
        <ContextMenu
          position={menu}
          request={menu.request}
          label={tr('Sidebar actions')}
          // a server's row has a handful of commands: no field to search them
          choiceList={!!menu.request.ids}
          onClose={() => setMenu(null)}
        />
      )}
    </aside>
  );
}
