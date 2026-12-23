import { countedText, tr } from '@/domain/language/text';
import { openInApp } from '@/renderer/state/recent-files';
import { chooseOpening } from './opening';
import { memo, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FileEntry, SearchPane } from '@/domain/contracts';
import {
  activeWorkspace,
  setActivePane,
  useViewer,
  report,
  getState,
  refreshClipboard,
  updatePane,
} from '@/renderer/state/store';
import { browseSession, useBrowseField } from '@/renderer/workspace/sessions';
import { useWorkspace } from '@/renderer/workspace/context';
import { useIndexedSearch } from './useIndexedSearch';
import { SearchCoverage } from './SearchCoverage';
import { indexedCoverage } from '@/domain/search/coverage';
import { ListView, fileRowID, type FileViewProps } from './views';
import { PathLabel } from '@/renderer/ui/PathLabel';
import { Icon } from '@/renderer/ui/Icon';
import { ContextMenu } from '@/renderer/ui/ContextMenu';
import { dragPicture } from '@/renderer/ui/DragLabel';
import { Empty, Loading } from '@/renderer/ui/primitives';
import { useCommandSource } from '@/renderer/commands/context';
import { folderCommands } from '@/renderer/commands/folder';
import { useFileDialogs } from './FileDialogs';
import { FileTable } from './FileTable';
import { FILE_DRAG, rememberDrag, useFileDrop } from './file-drop';
import { revealFile } from './anchors';
import { SelectionSize } from './sizes';
import { blankFileSpace, useFileKeyboard, useFileSelection } from './selection';
import { routeExplorerInput } from './input';
import { useCommands } from '@/renderer/commands/context';
import type { CommandRequest } from '@/renderer/commands/registry';
import { useContextPublish } from './context-publish';
import { requestRefresh } from '@/renderer/state/refresh';
import { plural } from '@/domain/plural';
const emptyEntries: FileEntry[] = [];
export const SearchExplorer = memo(function SearchExplorer({ id }: { id: string }) {
  const pane = useViewer((state) => activeWorkspace(state).panes.find((pane) => pane.id === id)) as
    SearchPane | undefined;
  const fileDialogs = useFileDialogs();
  const active = useViewer((state) => state.activePane);
  const workspace = useWorkspace();
  const [offset, setOffset] = useState(0);
  const [menu, setMenu] = useState<{ x: number; y: number; request: CommandRequest }>();
  const [selection, select] = useBrowseField(id, pane?.path || '', 'selection');
  const session = browseSession(id, pane?.path || '');
  const selecting = useFileSelection(session, select);
  const scope = JSON.stringify([pane?.query, pane?.content, pane?.recursive, pane?.allLocations]);
  useLayoutEffect(() => {
    if (session.searchScope !== undefined && session.searchScope !== scope) {
      selecting.clear();
      setOffset(0);
    }
    session.searchScope = scope;
  }, [scope, selecting, session]);
  const drops = useFileDrop(() => (pane?.allLocations ? undefined : pane?.path));
  const registry = useCommands();
  const opening = useViewer((state) => state.settings.settings.fileOpening);
  const searchSettings = useViewer((state) => state.settings.settings.search);
  const openEntry = (entry: FileEntry, linked = false, another = false) => {
    const evidence = search.result?.evidence?.find((hit) => hit.path === entry.path);
    if (evidence && !another) {
      void workspace.openEvidence(evidence, id).catch(report);
      return;
    }
    const origin = activeWorkspace().id;
    chooseOpening(
      entry,
      opening,
      linked,
      () => void openInApp(entry.path).catch(report),
      () =>
        void revealFile(id, entry.path)
          .then((link) =>
            workspace.openPath(entry.path, {
              workspaceID: origin,
              paneID: id,
              linked: true,
              another,
              link,
            }),
          )
          .catch(report),
    );
  };
  const surface = useRef<HTMLDivElement>(null);
  const rowPrefix = useId();
  const search = useIndexedSearch(
    pane?.query || '',
    pane?.allLocations ? undefined : pane?.path,
    !!pane,
    true,
    offset,
    pane?.content ?? false,
    pane?.recursive ?? true,
  );
  const entries = search.result?.entries || emptyEntries;
  const entryMap = useMemo(() => new Map(entries.map((entry) => [entry.path, entry])), [entries]);
  const selected = useMemo(
    () => selection.flatMap((path) => entryMap.get(path) || session.cache.get(path) || []),
    [selection, entryMap, session],
  );
  const set = useMemo(() => new Set(selection), [selection]);
  const recipes = useViewer((state) => state.settings.settings.recipes);
  useCommandSource(
    'folder:' + id,
    {
      context: () => ({
        scope: selected.length ? 'files' : 'folder',
        workspaceID: activeWorkspace().id,
        paneID: id,
        path: pane?.path,
        selection: selected,
        clipboard: getState().clipboard,
        jobs: getState().jobs,
      }),
      definitions: () =>
        folderCommands({
          ...fileDialogs.actions,
          open: (entries, linked, another) => {
            for (const entry of entries) openEntry(entry, linked, another);
          },
          contents: (entry) => workspace.open(entry, id, { browse: true }),
          path: () => {},
          search: () => {},
          refresh: () => requestRefresh(),
          selectAll: () => {
            if (!pane || (!offset && !search.result?.more)) {
              selecting.all(entries);
              return;
            }
            // Every indexed match across pages, each verified unchanged since indexing.
            void window.viewer
              .querySnapshot({
                query: pane.query,
                root: pane.allLocations ? undefined : pane.path,
                content: pane.content ?? false,
                recursive: pane.recursive ?? true,
                showHidden: true,
              })
              .then((snapshot) => {
                if (session.searchScope === scope) selecting.all(snapshot.entries);
              })
              .catch((error) => {
                if (session.searchScope !== scope) return;
                selecting.all(entries);
                report(error);
              });
          },
          invertSelection: () => selecting.invert(entries),
        }),
      valid: (context) => context.workspaceID === activeWorkspace().id,
    },
    [scope, selected, recipes, opening, offset, search.result?.more],
  );
  useContextPublish(id, active === id, selected);
  const handleKey = useFileKeyboard(id, (event) =>
    routeExplorerInput(event, {
      settings: getState().settings.settings,
      command: (name) => {
        void (async () => {
          if (name === 'paste' || name === 'paste-move') await refreshClipboard();
          await registry.invoke(name, { paneID: id });
        })().catch(report);
      },
      move: (key, range) => selecting.move(entries, key, range),
      clear: () => selecting.clear(),
      type: (text) => {
        selecting.type(entries, text);
      },
    }),
  );
  if (!pane)
    return <Empty title={tr('This search plane is gone')} detail={tr('Open the search again.')} />;
  // one page needs neither its buttons nor its name
  const paged = !!offset || !!search.result?.more;
  const props: FileViewProps = {
    paneID: id,
    idPrefix: rowPrefix,
    entries,
    selection,
    cursor: session.cursor,
    selectionSet: set,
    showHidden: true,
    select: (entry, event) => {
      setActivePane(id);
      surface.current?.focus({ preventScroll: true });
      selecting.click(entry, event, entries);
    },
    region: (found, base) => {
      setActivePane(id);
      selecting.region(found, base);
    },
    open: openEntry,
    context: (entry, event) => {
      event.preventDefault();
      void refreshClipboard(true);
      selecting.target(entry);
      setActivePane(id);
      setMenu({
        x: event.clientX,
        y: event.clientY,
        request: {
          paneID: id,
          scope: 'files',
          context: { selection: set.has(entry.path) ? selected : [entry] },
        },
      });
    },
    drag: (entry: FileEntry, event) => {
      const files = set.has(entry.path) ? selection : [entry.path];
      if (event.isTrusted) {
        event.preventDefault();
        const dragged = set.has(entry.path) ? selected : [entry];
        rememberDrag(dragged);
        void window.viewer
          .fileDragStart(files, dragPicture(event.currentTarget, dragged))
          .catch(report);
        return;
      }
      event.dataTransfer.setData(FILE_DRAG, JSON.stringify(files));
      event.dataTransfer.setData('text/plain', files.join('\n'));
      event.dataTransfer.effectAllowed = 'copyMove';
    },
  };
  return (
    <div
      className="folder-explorer search-explorer"
      tabIndex={0}
      role="group"
      aria-label={pane.name}
      aria-activedescendant={session.cursor ? fileRowID(rowPrefix, session.cursor) : undefined}
      onFocus={() => setActivePane(id)}
      ref={surface}
      data-file-owner={id}
      onPointerDown={() => setActivePane(id)}
      onKeyDownCapture={handleKey}
      {...drops}
      onClick={(event) => {
        if (
          event.button === 0 &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.shiftKey &&
          blankFileSpace(event.target)
        ) {
          selecting.clear();
          surface.current?.focus({ preventScroll: true });
        }
      }}
      onContextMenu={(event) => {
        if (!blankFileSpace(event.target)) return;
        event.preventDefault();
        setActivePane(id);
        void refreshClipboard(true);
        setMenu({
          x: event.clientX,
          y: event.clientY,
          request: { paneID: id, scope: 'folder', context: { selection: [] } },
        });
      }}
    >
      <div className="search-row">
        <Icon name="search" size={16} />
        <input
          aria-label={tr('Search query')}
          value={pane.query}
          onChange={(event) => {
            setOffset(0);
            updatePane(id, { query: event.target.value });
          }}
        />
        <label className="search-content-option">
          <input
            type="checkbox"
            checked={pane.content ?? false}
            onChange={(event) => {
              setOffset(0);
              updatePane(id, { content: event.target.checked });
            }}
          />
          {tr('Document text')}
        </label>
        {/* the scope keeps its own folder's name, home as ~, as every shown path */}
        {pane.allLocations ? (
          <span>{tr('Indexed locations')}</span>
        ) : (
          <PathLabel className="search-scope" path={pane.path} />
        )}
      </div>
      <SearchCoverage
        result={search.result}
        request={{
          query: pane.query,
          root: pane.allLocations ? undefined : pane.path,
          content: pane.content,
          recursive: pane.recursive,
          showHidden: true,
        }}
      />
      <FileTable paneID={id}>
        {search.error ? (
          <Empty title={tr('Search failed')} detail={search.error} />
        ) : search.running && !entries.length ? (
          <Loading label={tr('Searching…')} />
        ) : !entries.length ? (
          <Empty
            title={
              !search.result ||
              indexedCoverage(
                search.result,
                { root: pane.allLocations ? undefined : pane.path, content: pane.content },
                searchSettings,
              ).state !== 'complete'
                ? tr('No matches in the folders searched so far')
                : tr('No matching files')
            }
            detail={tr('Expand search coverage above to see locations, exclusions and limits.')}
          />
        ) : (
          <ListView {...props} />
        )}
      </FileTable>
      {/* A document search keeps its passage strip, selected or not, at one height, so the list
          never resizes as the selection changes. */}
      {pane.content &&
        (() => {
          if (selected.length !== 1)
            return (
              <div className="search-evidence muted">
                {selected.length
                  ? tr('{count} selected', { count: plural(selected.length, 'result') })
                  : tr('Select a result to see its passage.')}
              </div>
            );
          const hit = search.result?.evidence?.find((hit) => hit.path === selected[0]?.path);
          return hit ? (
            <div className="search-evidence">
              <button
                onClick={() => {
                  void workspace.openEvidence(hit, id).catch(report);
                }}
              >
                {hit.anchor.kind === 'pdf'
                  ? tr('Page {page}', { page: hit.anchor.page })
                  : hit.anchor.kind === 'epub'
                    ? tr('Chapter {value}', { value: hit.anchor.chapter + 1 })
                    : hit.anchor.kind === 'text'
                      ? tr('Line {line}', { line: hit.anchor.line })
                      : hit.anchor.kind === 'document'
                        ? tr('Passage {value}', { value: hit.anchor.block + 1 })
                        : hit.anchor.kind === 'image'
                          ? tr('Show in Picture')
                          : tr('Open Source')}
              </button>
              <p>{hit.quote}</p>
              {hit.coverage === 'partial' && (
                <span className="muted">{tr('Partially indexed')}</span>
              )}
            </div>
          ) : (
            <div className="search-evidence muted">
              {tr('No source passage is available for this match.')}
            </div>
          );
        })()}
      <footer className="folder-status">
        <span>
          {search.result?.status.running
            ? tr('Indexing in progress')
            : paged
              ? tr('{count} on this page', { count: plural(entries.length, 'result') })
              : plural(entries.length, 'result')}
          {selection.length
            ? ` · ${countedText(selection.length, '{count} selected', '{count} selected')}`
            : ''}
        </span>
        <SelectionSize entries={selected} />
        <div hidden={!paged}>
          <button disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 150))}>
            {tr('Previous')}
          </button>
          <button disabled={!search.result?.more} onClick={() => setOffset(offset + 150)}>
            {tr('Next')}
          </button>
        </div>
      </footer>
      {menu && (
        <ContextMenu
          position={menu}
          request={menu.request}
          label={tr('Search result actions')}
          onClose={() => setMenu(undefined)}
        />
      )}
      {fileDialogs.content}
    </div>
  );
});
