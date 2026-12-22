import { tr, trMessage } from '@/domain/language/text';
import { useContext, useState } from 'react';
import { errorText } from '@/renderer/ui/error-text';
import type { ResearchCollection } from '@/domain/workspaces/collections';
import { activeWorkspace, saveCollection, useViewer } from '@/renderer/state/store';
import { openZotero } from '@/renderer/workspace/zotero';
import { WorkspaceContext } from '@/renderer/workspace/context';
import { Dialog } from '@/renderer/ui/primitives';
import { PathLabel } from '@/renderer/ui/PathLabel';
import { researchBase, type ResearchContext, type ResearchFolders } from './research-files';

export function collectionFolders(collection: ResearchCollection): ResearchFolders {
  return {
    root: collection.sources[0],
    extra: collection.sources.slice(1),
    recursive: !!collection.recursive,
  };
}

function Scope({
  sources,
  recursive,
  query,
}: Pick<ResearchCollection, 'sources' | 'recursive' | 'query'>) {
  return (
    <div className="research-scope">
      {query && <code>{query}</code>}
      {sources.map((path, i) => (
        <PathLabel key={i} path={path} layout="wrap" />
      ))}
      {recursive && <span>{tr('Includes subfolders')}</span>}
    </div>
  );
}

export function ResearchCollections({
  context,
  folders,
  query,
  apply,
}: {
  context: ResearchContext;
  folders: ResearchFolders;
  query?: string;
  apply: (collection: ResearchCollection) => void;
}) {
  const workspace = useContext(WorkspaceContext);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const owner = useViewer((state) => activeWorkspace(state).id);
  const collections = useViewer((state) => activeWorkspace(state).collections);
  const saved = collections?.filter((item) => item.kind === 'research') ?? [];
  const scope = {
    sources: [folders.root ?? researchBase(context), ...folders.extra],
    recursive: folders.recursive,
    query: query?.trim() || undefined,
  };
  const close = () => {
    setOpen(false);
    setName('');
    setError('');
  };
  function save() {
    try {
      if (context.signal.aborted || owner !== activeWorkspace().id) return;
      if (saved.some((item) => item.name.toLowerCase() === name.trim().toLowerCase()))
        throw new Error(tr('A research collection already uses this name. Choose another name.'));
      saveCollection({ id: crypto.randomUUID(), kind: 'research', name, ...scope });
      close();
    } catch (problem) {
      setError(errorText(problem));
    }
  }
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        title={tr('Save or reuse research folders and searches')}
      >
        {tr('Collections…')}
      </button>
      {open && (
        <Dialog title={tr('Research Collections')} onClose={close}>
          <div className="dialog-body research-collections">
            <h3>{scope.query ? tr('Current search') : tr('Current folders')}</h3>
            <Scope {...scope} />
            <form
              onSubmit={(event) => {
                event.preventDefault();
                save();
              }}
            >
              <label className="field-label">
                {tr('Collection name')}
                <input
                  maxLength={100}
                  required
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                    setError('');
                  }}
                />
              </label>
              <button type="submit" className="primary" disabled={!name.trim()}>
                {scope.query ? tr('Save Search') : tr('Save Collection')}
              </button>
            </form>
            {error && (
              <p role="alert" className="error">
                {trMessage(error)}
              </p>
            )}
            <h3>{tr('Saved in this workspace')}</h3>
            {saved.length === 0 ? (
              <p className="muted">
                {tr('Saved folders and searches will appear here and in Collections and Basket.')}
              </p>
            ) : (
              <>
                {query === undefined && (
                  <p className="muted">
                    {tr('Citation checks use all references in the saved folders.')}
                  </p>
                )}
                {saved.map((item) => (
                  <div key={item.id} className="project-control-row">
                    <div>
                      <strong>{item.name}</strong>
                      <Scope {...item} />
                    </div>
                    <div className="research-actions">
                      <button
                        className="button-secondary"
                        aria-label={tr('Use {name}', { name: item.name })}
                        onClick={() => {
                          close();
                          apply(item);
                        }}
                      >
                        {query === undefined ? tr('Use Folders') : tr('Use')}
                      </button>
                      {workspace && (
                        <button
                          aria-label={tr('Open Plane for {name}', { name: item.name })}
                          onClick={() => {
                            try {
                              workspace.openCollection(item.id);
                              close();
                            } catch (problem) {
                              setError(errorText(problem));
                            }
                          }}
                        >
                          {tr('Open Plane')}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
          <footer>
            {workspace && (
              <button
                className="button-secondary dialog-leading-action"
                onClick={() => {
                  try {
                    openZotero(workspace);
                    close();
                  } catch (error) {
                    setError(errorText(error));
                  }
                }}
              >
                {tr('Open Zotero Library')}
              </button>
            )}
            <button onClick={close}>{tr('Done')}</button>
          </footer>
        </Dialog>
      )}
    </>
  );
}
