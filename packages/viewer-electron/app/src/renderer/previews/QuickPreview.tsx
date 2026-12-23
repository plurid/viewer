import { tr } from '@/domain/language/text';
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo } from 'react';
import type { ReactNode } from 'react';
import type { Resource } from '@/domain/contracts';
import {
  followQuickPreview,
  getState,
  quickPreview,
  report,
  stepQuickPreview,
} from '@/renderer/state/store';
import { CommandsContext } from '@/renderer/commands/context';
import { editable } from '@/renderer/commands/editing';
import { openPreviewed } from '@/renderer/commands/quick-preview';
import { useWorkspace } from '@/renderer/workspace/context';
import { selectedFiles, selectionCursor, setSelectionCursor } from '@/renderer/workspace/sessions';
import { hasFileKeyboard, routeFileKeyboard } from '@/renderer/explorer/selection';
import { useShortcutGlyphs } from '@/renderer/keys/hints';
import { withShortcut } from '@/domain/preferences/shortcuts';
import { Dialog, IconButton } from '@/renderer/ui/primitives';
import { OpenDefaultButton } from '@/renderer/ui/navigation/OpenDefaultButton';
import { PreviewTogether } from './PreviewTogether';
import { FolderCard } from './FolderCard';
import { HeldPreview } from './HeldPreview';
import { HeldPreviewHiddenContext } from './held-context';
import { QuickPreviewTools } from './QuickPreviewTools';
import { PreviewFacts, PreviewFileInfo } from './PreviewFileInfo';
import type { PreviewModule } from './contracts';
import type { HexToggle } from './PreviewHost';
import { baseName } from '@/domain/workspaces/planes';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import { MAX_TEXT_BYTES } from '@/domain/editing/documents';
import { kindLabel } from '@/domain/files/entries';

const arrows = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

/** Whether the focused part of the preview scrolls with this arrow itself, as a long text does. */
function scrollsWith(event: KeyboardEvent): boolean {
  const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown';
  let element = event.target instanceof Element ? event.target : null;
  for (; element && !element.matches('dialog'); element = element.parentElement) {
    const style = getComputedStyle(element);
    if (!['auto', 'scroll'].includes(vertical ? style.overflowY : style.overflowX)) continue;
    if (
      vertical
        ? element.scrollHeight > element.clientHeight
        : element.scrollWidth > element.clientWidth
    )
      return true;
  }
  return false;
}

/** Quick Preview's Edit while it shows a text file: ⌘E reaches it through the window's commands. */
let editShown: (() => void) | undefined;
/** Edits the text file Quick Preview shows; false when it shows none. */
export function quickPreviewEdit(): boolean {
  if (!editShown) return false;
  editShown();
  return true;
}

function QuickPreviewFooter({
  resource,
  module,
  hex,
  details,
  navigation,
  editKey,
  open,
}: {
  resource: Resource;
  module: PreviewModule;
  hex?: HexToggle;
  details?: readonly string[];
  navigation: ReactNode;
  editKey: string;
  open(file: string, edit: boolean): void;
}) {
  const hidden = useContext(HeldPreviewHiddenContext);
  const path = resource.entry.path;
  // a server's file is read only here, and no app of this Mac can open it by its place
  const onServer = hasRemoteLocationScheme(path);
  const canEdit = !onServer && module.editing === 'text' && resource.entry.size <= MAX_TEXT_BYTES;
  useLayoutEffect(() => {
    if (hidden) return;
    if (!canEdit) {
      editShown = undefined;
      return;
    }
    const action = () => open(path, true);
    editShown = action;
    return () => {
      if (editShown === action) editShown = undefined;
    };
  }, [hidden, canEdit, path, open]);
  return (
    <footer className="quick-preview-footer">
      {/* the dialog's title names the file */}
      <PreviewFileInfo
        entry={resource.entry}
        kind={module.id === 'hex' ? module.label : kindLabel(resource.entry)}
        details={details}
        named={false}
      />
      <div className="quick-preview-actions">
        {navigation}
        {/* Show as Hex is in "…"; its bytes shown, the way back is here */}
        {hex?.shown && (
          <button type="button" onClick={hex.toggle}>
            {tr('Show Preview')}
          </button>
        )}
        {!onServer && <OpenDefaultButton path={path} />}
        {canEdit && (
          <button title={withShortcut(tr('Edit Text'), editKey)} onClick={() => open(path, true)}>
            {tr('Edit')}
          </button>
        )}
        <button className="primary" onClick={() => open(path, false)}>
          {tr('Open Linked Plane')}
        </button>
      </div>
    </footer>
  );
}

export const QuickPreview = memo(function QuickPreview({
  session,
}: {
  session: NonNullable<ReturnType<typeof getState>['quickPreview']>;
}) {
  return session.together ? (
    <PreviewTogether session={session} />
  ) : (
    <OnePreview session={session} />
  );
});
function OnePreview({
  session,
}: {
  session: NonNullable<ReturnType<typeof getState>['quickPreview']>;
}) {
  const workspace = useWorkspace();
  const registry = useContext(CommandsContext);
  // Quick Look opens with at least one path, and stepping wraps within them.
  const path = session.paths[session.index] ?? session.paths[0] ?? '';
  useEffect(() => {
    // Space closes, Escape closes and the arrows move, once the key has bubbled: what has the focus
    // answers first. Taken at the window while capturing, they stepped a focused drawing to
    // another file instead of panning it, and Escape in the shading panel closed Quick Preview.
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || editable(event.target) || event.isComposing) return;
      if (event.key === ' ' || event.key === 'Escape') {
        if (event.repeat) return;
        event.preventDefault();
        quickPreview(null);
        return;
      }
      const quick = getState().quickPreview;
      if (
        !quick ||
        !arrows.includes(event.key) ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        scrollsWith(event)
      )
        return;
      const several = quick.paths.length > 1;
      const back = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
      // Several selected: Left and Right step through them, as Finder's Quick Look does.
      if (several && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        event.preventDefault();
        stepQuickPreview(back ? -1 : 1);
        return;
      }
      // The plane it came from closed: the arrows step through what it shows, if anything.
      const plane = quick.paneID && hasFileKeyboard(quick.paneID) ? quick.paneID : undefined;
      if (!plane) {
        if (several) {
          event.preventDefault();
          stepQuickPreview(back ? -1 : 1);
        }
        return;
      }
      // Otherwise every arrow moves the plane's selection as it would there, from the file shown.
      event.preventDefault();
      setSelectionCursor(plane, quick.paths[quick.index] ?? quick.paths[0]!);
      routeFileKeyboard(plane, {
        key: event.key,
        code: event.code,
        shiftKey: event.shiftKey,
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        target: document.body,
        preventDefault: () => {},
        stopPropagation: () => {},
        fromQuickPreview: true,
      });
      followQuickPreview(selectedFiles(plane), selectionCursor(plane));
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, []);
  const editKey = useShortcutGlyphs('edit-file');
  /** Opens the file as its plane, as Open Linked Plane does; `edit` starts its editor there. */
  const open = useCallback(
    (file: string, edit: boolean) => {
      void workspace
        .openPath(file, {
          workspaceID: session.workspaceID,
          paneID: session.paneID,
          linked: true,
          ...(edit ? { activate: true, edit: true } : {}),
        })
        .then(() => {
          const opened = getState().activePane;
          quickPreview(null);
          // Closing a native <dialog> restores focus to its source row.
          // Focus the destination after that restoration has completed.
          requestAnimationFrame(() => {
            if (opened) workspace.focusPane(opened, edit ? { activate: true } : undefined);
          });
        })
        .catch(report);
    },
    [session, workspace],
  );
  const count = session.paths.length;
  const navigation = useMemo(
    () =>
      count > 1 && (
        <div className="quick-preview-navigation">
          <IconButton
            icon="left"
            label={tr('Previous file')}
            onClick={() => stepQuickPreview(-1)}
          />
          {count <= 4 &&
            !session.folders?.length &&
            !session.paths.some(hasRemoteLocationScheme) && (
              <button onClick={() => quickPreview(session.paths, session, true)}>
                {tr('Preview Together')}
              </button>
            )}
          <span className="readout quick-preview-count">
            {session.index + 1} / {count}
          </span>
          <IconButton icon="right" label={tr('Next file')} onClick={() => stepQuickPreview(1)} />
        </div>
      ),
    [count, session],
  );
  // a folder has a card of its own in place of a file's preview
  const folder = session.folders?.find((entry) => entry.path === path);
  const footer = useCallback(
    (resource: Resource, module: PreviewModule, hex?: HexToggle, details?: readonly string[]) => (
      <QuickPreviewFooter
        resource={resource}
        module={module}
        hex={hex}
        details={details}
        navigation={navigation}
        editKey={editKey}
        open={open}
      />
    ),
    [open, navigation, editKey],
  );
  useEffect(
    () => () => {
      editShown = undefined;
    },
    [],
  );
  return (
    <Dialog
      title={baseName(path)}
      fileTitle
      wide
      className="quick-preview-dialog"
      tools={<QuickPreviewTools />}
      onClose={() => quickPreview(null)}
    >
      <div className="quick-preview">
        {folder ? (
          <div className="quick-preview-folder-view">
            <FolderCard key={folder.path} entry={folder} paneID={session.paneID} />
            <footer className="quick-preview-footer">
              <PreviewFacts kind={kindLabel(folder)} size="" />
              <div className="quick-preview-actions">
                {navigation}
                {registry && <button onClick={() => openPreviewed(registry)}>{tr('Open')}</button>}
                <button className="primary" onClick={() => open(folder.path, false)}>
                  {tr('Open Linked Plane')}
                </button>
              </div>
            </footer>
          </div>
        ) : (
          <HeldPreview path={path} quick renderFooter={footer} />
        )}
      </div>
    </Dialog>
  );
}
