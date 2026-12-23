import { countedText, currentLanguage, tr, trMessage } from '@/domain/language/text';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { FileEntry } from '@/domain/contracts';
import type { TrashItem, TrashSnapshot, TrashSortKey } from '@/domain/files/trash';
import {
  checkTrashSelection,
  originalTrashFolder,
  sortTrashItems,
  trashDateColumn,
  trashTexts,
} from '@/domain/files/trash';
import { formatBytes } from '@/domain/files/entries';
import { plural } from '@/domain/plural';
import { whileVisible } from '@/renderer/app/while-visible';
import { activeWorkspace, getState, useViewer } from '@/renderer/state/store';
import { useWorkspace } from '@/renderer/workspace/context';
import { openWorkspacePath } from '@/renderer/workspace/open-path';
import { FileIcon } from '@/renderer/explorer/views';
import { FileSelection } from '@/renderer/explorer/selection';
import { Dialog, Empty, IconButton, Loading, PathField } from '@/renderer/ui/primitives';
import { OperationWait } from '@/renderer/operations/ConflictPrompt';
import { Icon } from '@/renderer/ui/Icon';
import { FileName } from '@/renderer/ui/FileName';
import { PathLabel, useHome } from '@/renderer/ui/PathLabel';
import { asFile, originUnavailable, trashDate } from './items';
import { TrashMenu } from './TrashMenu';
import { TrashPreview } from './TrashPreview';
import { TrashInformation } from './TrashInformation';
import { trashMenuActions } from './menu-actions';
import { errorText } from '@/renderer/ui/error-text';
import { homeText } from '@/domain/files/path-label';

export function Trash({ onClose }: { onClose(): void }) {
  const workspace = useWorkspace();
  const platform = useViewer((state) => state.bootstrap.platform);
  const texts = trashTexts(platform);
  const title = texts.name;
  const rowID = useId();
  const [snapshot, setSnapshot] = useState<TrashSnapshot>();
  const [ancestors, setAncestors] = useState<TrashItem[]>([]);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const home = useHome();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [puttingBack, setPuttingBack] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: TrashSortKey; descending: boolean }>({
    key: 'name',
    descending: false,
  });
  const [menu, setMenu] = useState<{ x: number; y: number; ids: string[] }>();
  const [preview, setPreview] = useState<{ items: TrashItem[]; index: number }>();
  const [information, setInformation] = useState<TrashItem>();
  const scroll = useRef<HTMLDivElement>(null);
  const inventory = useRef<HTMLDivElement>(null);
  const live = useRef(true),
    reading = useRef(false),
    queued = useRef(false);
  const folder = useRef<string | undefined>(undefined);
  const focusAfterRead = useRef(true);
  const selectionState = useRef({
    selection: [] as string[],
    anchor: '',
    cursor: '',
    cache: new Map<string, FileEntry>(),
  });
  const selection = useMemo(
    () =>
      new FileSelection(selectionState.current, (ids) => {
        selectionState.current.selection = ids;
        setSelected(ids);
      }),
    [],
  );
  const refresh = useCallback(async () => {
    if (reading.current) {
      queued.current = true;
      return;
    }
    reading.current = true;
    const requested = folder.current;
    try {
      const value = await window.viewer.trashList(requested);
      if (live.current && requested === folder.current) {
        setSnapshot(value);
        setAncestors(value.ancestors ?? []);
        setError('');
        const present = new Set(value.items.map((item) => item.id));
        const remaining = selectionState.current.selection.filter((id) => present.has(id));
        selectionState.current.selection = remaining;
        setSelected(remaining);
      }
    } catch (error) {
      if (live.current && requested === folder.current) {
        setError(errorText(error));
        setSnapshot(undefined);
      }
    } finally {
      reading.current = false;
      if (live.current && requested === folder.current) setLoading(false);
      if (live.current && queued.current) {
        queued.current = false;
        void refresh();
      }
    }
  }, []);
  useEffect(() => {
    live.current = true;
    void refresh();
    const stop = whileVisible(() => {
      if (!reading.current) void refresh();
    }, 5000);
    const focus = () => {
      void refresh();
    };
    window.addEventListener('focus', focus);
    return () => {
      live.current = false;
      stop();
      window.removeEventListener('focus', focus);
    };
  }, [refresh]);
  const dateKind = trashDateColumn(snapshot?.items ?? []);
  const sortKey = sort.key === 'date' && !dateKind ? 'name' : sort.key;
  const items = useMemo(
    () =>
      sortTrashItems(
        (snapshot?.items ?? []).filter((item) =>
          item.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
        ),
        sortKey,
        sort.descending,
        dateKind,
      ),
    [snapshot, query, sortKey, sort.descending, dateKind],
  );
  const files = useMemo(() => items.map(asFile), [items]);
  const selectedIDs = useMemo(() => new Set(selected), [selected]);
  const selectedItems = useMemo(
    () => items.filter((item) => selectedIDs.has(item.id)),
    [items, selectedIDs],
  );
  const selectedItem = selectedItems.length === 1 ? selectedItems[0] : undefined;
  const rows = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => 40,
    overscan: 8,
  });
  // The list's own scroll bar takes room the headings above it do not have: they keep the same
  // room, so Size lines up over its column whatever the scroll bar setting.
  useLayoutEffect(() => {
    const list = scroll.current;
    inventory.current?.style.setProperty(
      '--trash-gutter',
      `${list ? list.offsetWidth - list.clientWidth : 0}px`,
    );
  });
  const unavailable =
    snapshot?.locations.filter((location) => location.state === 'unavailable') ?? [];
  useEffect(() => {
    if (!loading && focusAfterRead.current && scroll.current) {
      focusAfterRead.current = false;
      scroll.current.focus({ preventScroll: true });
    }
  }, [loading]);
  const go = (id?: string) => {
    focusAfterRead.current = true;
    // The rows still show the last read while a child loads. Navigate from the requested path.
    const index = ancestors.findIndex((entry) => entry.id === id);
    const child = items.find((entry) => entry.id === id);
    setAncestors(
      !id
        ? []
        : index >= 0
          ? ancestors.slice(0, index + 1)
          : child
            ? [...ancestors, child]
            : ancestors,
    );
    folder.current = id;
    selection.clear();
    setMenu(undefined);
    setQuery('');
    setLoading(true);
    setActionError('');
    setNotice('');
    void refresh();
  };
  async function action(work: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      await work();
    } catch (error) {
      if (live.current) setActionError(errorText(error));
    } finally {
      await refresh();
      if (live.current) setBusy(false);
    }
  }
  async function restore(ids: string[], destination: 'original' | 'choose') {
    checkTrashSelection(ids);
    setPuttingBack(true);
    const value = await window.viewer.trashRestore(ids, destination).finally(() => {
      if (live.current) setPuttingBack(false);
    });
    if (value.cancelled) return false;
    if (live.current) {
      setNotice(tr('{count} put back.', { count: plural(value.restored, 'item') }));
      selection.clear();
      await refresh();
    }
    return true;
  }
  async function openOriginal(item: TrashItem) {
    if (!item.originalPath) return;
    const workspaceID = activeWorkspace().id;
    let opened: boolean;
    try {
      opened = await openWorkspacePath(
        originalTrashFolder(item.originalPath),
        {
          workspaceID,
          another: true,
          directory: true,
        },
        workspace,
      );
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'ENOENT' || code === 'ENOTDIR')
        throw new Error(
          tr('The original folder no longer exists. Use Put Back To… to choose another folder.'),
        );
      throw error;
    }
    if (!live.current) return;
    if (!opened) {
      setNotice(tr('Opening the original folder was canceled.'));
      return;
    }
    const paneID = getState().activePane;
    onClose();
    requestAnimationFrame(() => {
      if (activeWorkspace().id === workspaceID && paneID) workspace.focusPane(paneID);
    });
  }
  const sortHeading = (key: TrashSortKey, label: string, note?: string) => {
    const active = sortKey === key;
    return (
      <button
        title={trMessage(note)}
        aria-pressed={active}
        aria-label={
          active
            ? sort.descending
              ? tr('{label}: sorted descending. Sort ascending', { label })
              : tr('{label}: sorted ascending. Sort descending', { label })
            : tr('{label}: sort ascending', { label })
        }
        onClick={() => setSort({ key, descending: active ? !sort.descending : false })}
      >
        {label}
        {active && <Icon name={sort.descending ? 'down' : 'up'} size={12} />}
      </button>
    );
  };
  const showPreview = (ids: string[]) => {
    const wanted = new Set(ids);
    const chosen = items.filter(
      (item) => wanted.has(item.id) && !item.directory && item.previewable !== false,
    );
    if (chosen.length) setPreview({ items: chosen, index: 0 });
  };
  const open = (item: TrashItem) => (item.directory ? go(item.id) : showPreview([item.id]));
  const closeMenu = () => {
    setMenu(undefined);
    scroll.current?.focus({ preventScroll: true });
  };
  const menuIDs = new Set(menu?.ids);
  const menuItems = menu ? items.filter((item) => menuIDs.has(item.id)) : [];
  const menuActions = trashMenuActions(menuItems, menu?.ids ?? [], {
    go,
    showPreview,
    act: (work) => void action(work),
    restore,
    openOriginal,
    information: setInformation,
  });
  return (
    <>
      <Dialog title={title} onClose={onClose} className="trash-dialog">
        {/* DESIGN.md: Back and the path only inside a folder. At the top their two cells stay
            empty, so Quick Look and Put Back keep their place when a folder opens. */}
        <div className="trash-toolbar has-parent">
          {folder.current ? (
            <>
              <IconButton
                icon="left"
                label={tr('Back to parent folder')}
                onClick={() => go(ancestors.at(-2)?.id)}
              />
              <nav className="trash-breadcrumbs" aria-label={tr('Trash path')}>
                <button onClick={() => go()}>
                  <Icon name="trash" size={16} />
                  {title}
                </button>
                {ancestors.map((item, index) => (
                  <span key={item.id}>
                    <Icon name="right" size={12} />
                    <button
                      onClick={() => go(item.id)}
                      aria-current={index === ancestors.length - 1 ? 'page' : undefined}
                      title={item.name}
                    >
                      {item.name}
                    </button>
                  </span>
                ))}
              </nav>
            </>
          ) : (
            <>
              <span aria-hidden="true" />
              <span aria-hidden="true" />
            </>
          )}
          <div className="trash-selection-actions">
            <IconButton
              icon="eye"
              label={tr('Quick Look')}
              disabled={
                busy || !selectedItems.some((item) => !item.directory && item.previewable !== false)
              }
              onClick={() => showPreview(selected)}
            />
            <button
              disabled={busy || !selectedItems.length || !window.viewerNative}
              onClick={() =>
                void action(() =>
                  restore(
                    selected,
                    selectedItems.every((item) => item.originalPath) ? 'original' : 'choose',
                  ),
                )
              }
            >
              {/* with nothing selected it is Put Back, not a choice of folder for no items; both
                  labels take the wider one's room, so the button keeps its width */}
              <span className="swap-label">
                <span aria-hidden={!selectedItems.every((item) => item.originalPath)}>
                  {tr('Put Back')}
                </span>
                <span aria-hidden={selectedItems.every((item) => item.originalPath)}>
                  {tr('Put Back To…')}
                </span>
              </span>
            </button>
          </div>
          <label className="trash-search">
            <Icon name="search" size={16} />
            <input
              aria-label={tr('Search Trash')}
              placeholder={tr('Search')}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                selection.clear();
              }}
            />
          </label>
        </div>
        <div className="trash-body">
          {/* a folder opening keeps the rows before it until its own arrive */}
          {puttingBack && <OperationWait label={tr('Putting items back…')} />}
          {loading && !items.length && <Loading label={texts.loading} />}
          {(error || actionError) && (
            <p className="error trash-message" role="alert">
              {homeText(actionError || error, home)}
            </p>
          )}
          {unavailable.length > 0 && (
            <div className="trash-access" aria-label={tr("Trash locations Viewer can't read")}>
              {unavailable.map((location) => (
                <div key={location.id}>
                  <div>
                    <strong>{location.name}</strong>
                    <p>{location.message && homeText(location.message, home)}</p>
                  </div>
                  {location.canRequestAccess && (
                    <button
                      disabled={busy}
                      onClick={() => void action(() => window.viewer.trashAccess(location.id))}
                    >
                      {location.access === 'privacy'
                        ? tr('Open Privacy Settings…')
                        : tr('Allow Folder Access…')}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {!loading && !error && items.length === 0 && (
            <Empty
              icon={ancestors.length ? 'folder' : 'trash'}
              title={
                query
                  ? tr('No matching files')
                  : ancestors.length
                    ? tr('This folder is empty')
                    : unavailable.length
                      ? texts.closed
                      : texts.empty
              }
            />
          )}
          {items.length > 0 && (
            <div
              ref={inventory}
              className={`trash-inventory ${dateKind ? 'with-date' : ''}`}
              aria-busy={loading || undefined}
            >
              <div className="trash-row trash-heading" role="group" aria-label={tr('Sort Trash')}>
                {sortHeading('name', tr('Name'))}
                {sortHeading('originalPath', tr('Original location'))}
                {dateKind &&
                  (dateKind === 'deleted'
                    ? sortHeading('date', tr('Date deleted'))
                    : // said once on the heading, not on every row: not a deletion time
                      sortHeading('date', tr('Date added'), tr('When it arrived in the Trash.')))}
                {sortHeading('size', tr('Size'))}
              </div>
              <div
                className="trash-scroll"
                ref={scroll}
                tabIndex={0}
                role="listbox"
                aria-label={texts.items}
                aria-multiselectable
                aria-activedescendant={
                  items.some((item) => item.id === selectionState.current.cursor)
                    ? `${rowID}-${selectionState.current.cursor}`
                    : undefined
                }
                onClick={(event) => {
                  if (
                    event.target === event.currentTarget ||
                    (event.target as Element).classList.contains('trash-rows')
                  )
                    selection.clear();
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || menu) return;
                  if (
                    loading &&
                    event.key !== 'Backspace' &&
                    !(event.key === 'ArrowUp' && event.altKey)
                  )
                    return;
                  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
                    event.preventDefault();
                    selection.all(files);
                  } else if (
                    event.key === 'ContextMenu' ||
                    (event.key === 'F10' && event.shiftKey)
                  ) {
                    event.preventDefault();
                    const target = document.getElementById(
                      `${rowID}-${selectionState.current.cursor}`,
                    );
                    if (selected.length && target) {
                      const rect = target.getBoundingClientRect();
                      setMenu({ x: rect.left + 24, y: rect.bottom, ids: selected });
                    }
                  } else if (
                    (event.key === 'Backspace' || (event.key === 'ArrowUp' && event.altKey)) &&
                    folder.current
                  ) {
                    event.preventDefault();
                    go(ancestors.at(-2)?.id);
                  } else if (
                    ['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'].includes(
                      event.key,
                    )
                  ) {
                    event.preventDefault();
                    selection.move(
                      files,
                      event.key,
                      event.shiftKey,
                      1,
                      Math.max(1, Math.floor((scroll.current?.clientHeight || 400) / 40)),
                    );
                    const index = files.findIndex(
                      (entry) => entry.path === selectionState.current.cursor,
                    );
                    if (index >= 0) rows.scrollToIndex(index);
                  } else if (event.key === ' ' && !event.metaKey && !event.ctrlKey) {
                    event.preventDefault();
                    showPreview(selected);
                  } else if (
                    event.key === 'Enter' &&
                    selectedItems.length === 1 &&
                    selectedItems[0]
                  ) {
                    event.preventDefault();
                    open(selectedItems[0]);
                  } else if (event.key === 'Escape' && selected.length) {
                    event.preventDefault();
                    event.stopPropagation();
                    selection.clear();
                  } else if (
                    event.key.length === 1 &&
                    !event.metaKey &&
                    !event.ctrlKey &&
                    !event.altKey
                  ) {
                    const matched = selection.type(files, event.key);
                    if (matched) rows.scrollToIndex(files.indexOf(matched));
                  }
                  event.stopPropagation();
                }}
              >
                <div
                  className="trash-rows"
                  style={{ height: rows.getTotalSize(), position: 'relative' }}
                >
                  {rows.getVirtualItems().map((row) => {
                    const item = items[row.index],
                      file = files[row.index];
                    if (!item || !file) return null;
                    return (
                      <div
                        role="option"
                        aria-selected={selectedIDs.has(item.id)}
                        id={`${rowID}-${item.id}`}
                        data-trash-id={item.id}
                        className={`trash-row ${selectedIDs.has(item.id) ? 'is-selected' : ''}`}
                        key={item.id}
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          right: 0,
                          height: row.size,
                          transform: `translateY(${row.start}px)`,
                        }}
                        onClick={(event) => {
                          if (loading) return;
                          scroll.current?.focus({ preventScroll: true });
                          selection.click(file, event, files);
                        }}
                        onDoubleClick={() => {
                          if (!loading) open(item);
                        }}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          if (loading) return;
                          selection.target(file);
                          setMenu({
                            x: event.clientX,
                            y: event.clientY,
                            ids: [...selectionState.current.selection],
                          });
                        }}
                      >
                        <span className="trash-filename">
                          <FileIcon entry={file} size={18} />
                          <FileName name={item.name} />
                          {item.directory && <Icon name="right" size={12} />}
                        </span>
                        {item.originalPath ? (
                          <PathLabel
                            className="muted"
                            path={originalTrashFolder(item.originalPath)}
                          />
                        ) : (
                          <span className="muted" title={originUnavailable}>
                            {tr('Unknown')}
                          </span>
                        )}
                        {dateKind && (
                          <span>
                            {trashDate(dateKind === 'deleted' ? item.deleted : item.addedToTrash)}
                          </span>
                        )}
                        <span>{item.directory ? '' : formatBytes(item.size)}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
          {snapshot?.truncated && (
            <p className="trash-message" role="status">
              {tr('Showing the first {count} items.', {
                count: items.length.toLocaleString(currentLanguage()),
              })}
            </p>
          )}
          {notice && (
            <p className="trash-message" role="status">
              {homeText(notice, home)}
            </p>
          )}
        </div>
        {/* always there, one line high, so the list never changes height as the selection does */}
        <section className="trash-origin-details" aria-label={tr('Original location details')}>
          <div>
            <span className="muted">{tr('Original location')}</span>
            {!selectedItem ? (
              <p className="muted">
                {selected.length
                  ? tr('{count} selected', { count: plural(selected.length, 'item') })
                  : tr('Select an item to see where it came from.')}
              </p>
            ) : selectedItem.originalPath ? (
              <PathField
                className="trash-original-path"
                path={selectedItem.originalPath}
                layout="line"
              />
            ) : (
              <p>{originUnavailable}</p>
            )}
          </div>
          {selectedItem &&
            (selectedItem.originalPath ? (
              <button disabled={busy} onClick={() => void action(() => openOriginal(selectedItem))}>
                {tr('Show Original Folder')}
              </button>
            ) : (
              <button
                disabled={busy || !window.viewerNative}
                onClick={() => void action(() => restore([selectedItem.id], 'choose'))}
              >
                {tr('Put Back To…')}
              </button>
            ))}
        </section>
        <footer className="trash-footer">
          <span className="muted" role="status">
            {snapshot
              ? `${plural(items.length, 'item')}${selected.length ? ` · ${countedText(selected.length, '{count} selected', '{count} selected')}` : ''}`
              : ''}
          </span>
          <button
            className="danger trash-empty"
            disabled={busy || loading || !snapshot?.canEmpty || !window.viewerNative}
            onClick={(event) => {
              // Synthetic click()/dispatchEvent cannot start a destructive UI.
              // The bridge only presents native confirmation; it cannot approve.
              if (event.nativeEvent.isTrusted && snapshot)
                void action(() => window.viewer.trashConfirmation(snapshot.revision));
            }}
          >
            {texts.emptyMenu}
          </button>
          <div className="trash-utility-actions">
            <button disabled={busy || loading} onClick={() => void refresh()}>
              {tr('Refresh')}
            </button>
            <button onClick={onClose}>{tr('Done')}</button>
          </div>
        </footer>
        {menu && !busy && <TrashMenu position={menu} actions={menuActions} onClose={closeMenu} />}
      </Dialog>
      {preview && (
        <TrashPreview
          items={preview.items}
          initial={preview.index}
          restore={restore}
          onClose={() => setPreview(undefined)}
        />
      )}
      {information && (
        <TrashInformation
          item={information}
          busy={busy}
          onClose={() => setInformation(undefined)}
          openOriginal={(item) => void action(() => openOriginal(item))}
          restore={(item) =>
            void action(() => restore([item.id], item.originalPath ? 'original' : 'choose'))
          }
        />
      )}
    </>
  );
}
