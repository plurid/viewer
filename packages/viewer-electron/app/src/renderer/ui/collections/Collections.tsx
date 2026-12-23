import { tr, trMessage } from '@/domain/language/text';
import { readCollectionFiles } from '@/renderer/explorer/collection-files';
import { PathLabel } from '@/renderer/ui/PathLabel';
import { useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  activeWorkspace,
  useViewer,
  basketEntries,
  removeFromBasket,
  saveCollection,
  changeWorkspace,
} from '@/renderer/state/store';
import { useWorkspace } from '@/renderer/workspace/context';
import { Dialog, Loading } from '@/renderer/ui/primitives';
import { prepareOperationReview } from '@/renderer/ui/operations/OperationReview';
import { errorText } from '@/renderer/ui/error-text';
import { maxQueryLength } from '@/domain/search/query';
import { useWindowEvent } from '@/renderer/app/window-events';
import { Disclosure } from '@/renderer/ui/Disclosure';
import { plural } from '@/domain/plural';
/** Every basket reference stays reachable, however many there are. */
function BasketList({ paths, busy }: { paths: string[]; busy: boolean }) {
  const viewport = useRef<HTMLDivElement>(null);
  const rows = useVirtualizer({
    count: paths.length,
    getScrollElement: () => viewport.current,
    estimateSize: () => 40,
    overscan: 8,
  });
  if (!paths.length) return null;
  return (
    <div ref={viewport} className="basket-list">
      <div style={{ height: rows.getTotalSize(), position: 'relative' }}>
        {rows.getVirtualItems().map((virtual) => {
          const path = paths[virtual.index];
          if (path === undefined) return null;
          return (
            <div
              key={path}
              className="project-control-row"
              style={{
                position: 'absolute',
                width: '100%',
                height: virtual.size,
                transform: `translateY(${virtual.start}px)`,
              }}
            >
              <PathLabel path={path} />
              <button disabled={busy} onClick={() => removeFromBasket([path])}>
                {tr('Remove')}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
export function CollectionControls() {
  const space = useViewer(activeWorkspace),
    workspace = useWorkspace();
  const [open, setOpen] = useState(false),
    [name, setName] = useState(''),
    [query, setQuery] = useState(''),
    [queryRoot, setQueryRoot] = useState(''),
    [content, setContent] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useWindowEvent('viewer:collections', () => {
    setOpen(true);
    setError('');
  });
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  if (!open) return null;
  const basket = space.basket ?? [];
  const save = (kind: 'explicit' | 'query') => {
    saveCollection({
      id: crypto.randomUUID(),
      name: name.trim(),
      kind,
      sources: kind === 'explicit' ? basket.map((item) => item.path) : [queryRoot],
      ...(kind === 'query' ? { query, content, recursive: true } : {}),
    });
    setName('');
  };
  return (
    <Dialog wide title={tr('Collections and Basket')} onClose={() => !busy && setOpen(false)}>
      <div className="dialog-body collections-body">
        <div className="project-control-row">
          <strong>{tr('Basket · {count}', { count: plural(basket.length, 'file') })}</strong>
          <button
            disabled={busy || !basket.length}
            onClick={() => removeFromBasket(basket.map((item) => item.path))}
          >
            {tr('Clear Basket')}
          </button>
        </div>
        <BasketList paths={basket.map((item) => item.path)} busy={busy} />
        <div className="settings-actions">
          <button
            disabled={busy || !basket.length}
            onClick={() =>
              void run(async () => {
                const root = await window.viewer.chooseFolder();
                if (!root) return;
                await prepareOperationReview(tr('Copy Basket Files'), [
                  {
                    kind: 'copy',
                    sources: basket.map((item) => item.path),
                    expectedSources: basket.map(({ path, version }) => ({ path, version })),
                    destination: root,
                  },
                ]);
                setOpen(false);
              })
            }
          >
            {tr('Review Copy…')}
          </button>
          <button
            disabled={busy || !basket.length}
            onClick={() =>
              void run(async () => {
                const root = await window.viewer.chooseFolder();
                if (!root) return;
                await prepareOperationReview(tr('Move Basket Files'), [
                  {
                    kind: 'move',
                    sources: basket.map((item) => item.path),
                    expectedSources: basket.map(({ path, version }) => ({ path, version })),
                    destination: root,
                  },
                ]);
                setOpen(false);
              })
            }
          >
            {tr('Review Move…')}
          </button>
          <button
            disabled={busy || !basket.length}
            onClick={() =>
              void run(async () => {
                const workspaceID = space.id;
                const checked = await readCollectionFiles(basket.map((item) => item.path));
                if (activeWorkspace().id !== workspaceID) return;
                basketEntries(checked.entries);
                if (checked.errors.length) setError(checked.errors.slice(0, 100).join('\n'));
              })
            }
          >
            {tr('Check Files Again')}
          </button>
        </div>
        <label className="field-label">
          {tr('Collection name')}
          <input value={name} maxLength={100} onChange={(event) => setName(event.target.value)} />
        </label>
        <div className="settings-actions">
          <button
            disabled={busy || !basket.length || !name.trim()}
            onClick={() => {
              try {
                save('explicit');
              } catch (error) {
                setError(errorText(error));
              }
            }}
          >
            {tr('Save Basket as Collection')}
          </button>
        </div>
        <Disclosure variant="compact" summary={tr('New query collection')}>
          <div className="collections-query-form">
            <label className="field-label">
              {tr('Query')}
              <input
                value={query}
                maxLength={maxQueryLength}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <label className="field-label">
              {tr('Folder')}
              <input value={queryRoot} onChange={(event) => setQueryRoot(event.target.value)} />
            </label>
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const root = await window.viewer.chooseFolder();
                  if (root) setQueryRoot(root);
                })
              }
            >
              {tr('Choose Folder…')}
            </button>
            <label className="review-checkpoint">
              <input
                type="checkbox"
                checked={content}
                onChange={(event) => setContent(event.target.checked)}
              />
              <span>{tr('Search indexed file contents')}</span>
            </label>
            <button
              disabled={busy || !name.trim() || !query.trim() || !queryRoot}
              onClick={() => {
                try {
                  save('query');
                } catch (error) {
                  setError(errorText(error));
                }
              }}
            >
              {tr('Save Query Collection')}
            </button>
          </div>
        </Disclosure>
        <h3>{tr('Named collections')}</h3>
        {(space.collections ?? []).map((collection) => (
          <div className="project-control-row" key={collection.id}>
            <span>
              <strong>{collection.name}</strong>
              <small>
                {collection.kind === 'zotero'
                  ? tr('Local Zotero library · Read only')
                  : collection.kind === 'research'
                    ? [
                        tr('Research'),
                        plural(collection.sources.length, 'folder'),
                        collection.recursive && tr('Subfolders'),
                        collection.query,
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : collection.kind === 'explicit'
                      ? plural(collection.sources.length, 'file')
                      : collection.kind === 'tag'
                        ? tr('Tagged “{tag}”', { tag: collection.tag })
                        : collection.query}
              </small>
            </span>
            <div className="settings-actions">
              <button
                disabled={busy}
                onClick={() => {
                  workspace.openCollection(collection.id);
                  setOpen(false);
                }}
              >
                {tr('Open Plane')}
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  for (const pane of space.panes)
                    if (pane.type === 'collection' && pane.collectionID === collection.id)
                      workspace.closePane(pane.id);
                  changeWorkspace((value) => ({
                    ...value,
                    collections: value.collections?.filter((item) => item.id !== collection.id),
                    ...(value.project
                      ? {
                          project: {
                            ...value.project,
                            definition: {
                              ...value.project.definition,
                              collections: value.project.definition.collections?.filter(
                                (item) => item.id !== collection.id,
                              ),
                            },
                          },
                        }
                      : {}),
                  }));
                }}
              >
                {tr('Remove')}
              </button>
            </div>
          </div>
        ))}
        {busy && <Loading />}
        {error && (
          <p className="error" role="alert">
            {trMessage(error)}
          </p>
        )}
      </div>
      <footer>
        <button disabled={busy} onClick={() => setOpen(false)}>
          {tr('Done')}
        </button>
      </footer>
    </Dialog>
  );
}
