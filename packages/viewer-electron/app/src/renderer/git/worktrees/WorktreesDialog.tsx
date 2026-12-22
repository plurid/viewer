/*
 * THESIS: Choose a real checkout and place its folder beside the current one.
 * OWN-WORLD: Existing Viewer dialog, flat branch/location rows, shared theme tokens.
 * STORY: Find a branch, inspect its state, open a view or return to an existing one.
 * First viewport: Search and repository, checkout list, selected status, explicit open actions.
 * FORM: Operate-mode extension; inherited interface, no new visual identity.
 */
import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CapturedTarget } from '@/domain/automation/actions';
import type { GitSnapshot } from '@/domain/comparison/git';
import {
  worktreeLabel,
  type WorktreeCatalog,
  type WorktreeCreation,
} from '@/domain/comparison/worktrees';
import { errorText } from '@/renderer/ui/error-text';
import type { WorkspaceController } from '@/renderer/workspace/context';
import { getState, receiveSettings, useViewer } from '@/renderer/state/store';
import { Dialog, IconButton, PathField } from '@/renderer/ui/primitives';
import { PathLabel } from '@/renderer/ui/PathLabel';
import { useListKeys } from '@/renderer/ui/useListKeys';
import './worktrees.css';
import { CreateWorktree } from './CreateWorktree';
import { plural } from '@/domain/plural';

interface Inspection {
  id: string;
  snapshot?: GitSnapshot;
  error?: string;
}

export function WorktreesDialog({
  target,
  workspace,
  onClose,
  taskMode = false,
}: {
  target: CapturedTarget;
  workspace: WorkspaceController;
  onClose(): void;
  taskMode?: boolean;
}) {
  const [catalog, setCatalog] = useState<WorktreeCatalog>();
  const [selectedID, setSelectedID] = useState('');
  const [search, setSearch] = useState('');
  const [inspection, setInspection] = useState<Inspection>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [creating, setCreating] = useState(taskMode);
  const [taskName, setTaskName] = useState('');
  const [createdCheckout, setCreatedCheckout] = useState<string>();
  const [partialTask, setPartialTask] = useState<string>();
  const enabled = useViewer((state) => state.settings.settings.git.enabled);
  const panes = useViewer(
    (state) => state.saved.workspaces.find((space) => space.id === target.workspaceID)?.panes,
  );
  const mounted = useRef(false);
  const pending = useRef(false);
  const catalogRef = useRef<WorktreeCatalog | undefined>(undefined);
  const list = useRef<HTMLDivElement>(null);
  const visible = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return (
      catalog?.worktrees.filter(
        (tree) =>
          !needle || `${worktreeLabel(tree)} ${tree.path}`.toLocaleLowerCase().includes(needle),
      ) ?? []
    );
  }, [catalog, search]);
  const selected = visible.find((tree) => tree.id === selectedID) ?? visible[0];
  const existing = selected
    ? (panes?.filter((pane) => pane.type === 'folder' && pane.path === selected.path).length ?? 0)
    : 0;
  const status = inspection?.id === selected?.id ? inspection : undefined;
  const finishTask = async (paneID: string) => {
    const space = getState().saved.workspaces.find((space) => space.id === target.workspaceID);
    const pane = space?.panes.find((pane) => pane.id === paneID);
    if (pane?.type !== 'folder' || getState().saved.activeWorkspace !== space?.id)
      throw new Error(
        tr('The checkout was created, but its workspace changed. Open it from Worktrees.'),
      );
    const id = await workspace.newTaskArea(
      {
        ...target,
        paneID,
        panePath: pane.path,
        directory: pane.path,
        rootID: workspace.rootID(paneID) ?? paneID,
        selection: [],
      },
      taskName,
    );
    setPartialTask(id);
    await workspace.setupTaskArea(id);
    setPartialTask(undefined);
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const current = catalogRef.current;
      if (current)
        void window.viewer.gitWorktrees({ kind: 'release', catalogID: current.id }).catch(() => {});
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void window.viewer
      .gitWorktrees({ kind: 'list', directory: target.directory })
      .then((reply) => {
        if (reply.kind !== 'catalog')
          throw new Error(tr('Viewer couldn’t read the worktree list.'));
        if (cancelled) {
          void window.viewer
            .gitWorktrees({ kind: 'release', catalogID: reply.catalog.id })
            .catch(() => {});
          return;
        }
        const previous = catalogRef.current;
        catalogRef.current = reply.catalog;
        setCatalog(reply.catalog);
        setSelectedID(
          reply.catalog.worktrees.find((tree) => tree.path === reply.catalog.currentPath)?.id ??
            reply.catalog.worktrees[0]?.id ??
            '',
        );
        setError('');
        if (previous)
          void window.viewer
            .gitWorktrees({ kind: 'release', catalogID: previous.id })
            .catch(() => {});
      })
      .catch((error) => {
        if (!cancelled) setError(errorText(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [target.directory, reload]);

  useEffect(() => {
    if (!catalog || !selected?.available) return;
    let cancelled = false;
    const id = selected.id;
    // Coalesce rapid keyboard selection before starting a bounded status read.
    const timer = setTimeout(() => {
      void window.viewer
        .gitWorktrees({ kind: 'inspect', catalogID: catalog.id, worktreeID: id })
        .then((reply) => {
          if (reply.kind !== 'status')
            throw new Error(tr('Viewer couldn’t read this checkout’s status.'));
          if (!cancelled) setInspection({ id, snapshot: reply.snapshot });
        })
        .catch((error) => {
          if (!cancelled) setInspection({ id, error: errorText(error) });
        });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [catalog, selected?.id, selected?.available]);

  const open = async (another = false, id = selected?.id) => {
    if (
      !catalog ||
      !catalog.worktrees.find((tree) => tree.id === id)?.available ||
      pending.current ||
      partialTask ||
      (taskMode && !taskName.trim())
    )
      return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const paneID = await workspace.openWorktree(
        target,
        { catalogID: catalog.id, worktreeID: id! },
        another,
      );
      if (taskMode) await finishTask(paneID);
      if (mounted.current) onClose();
    } catch (error) {
      if (mounted.current) setError(errorText(error));
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const create = async (checkout: WorktreeCreation['checkout'], destination: string) => {
    if (!catalog || catalog.creationProblem || pending.current || partialTask || createdCheckout)
      return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      if (taskMode) {
        const space = getState().saved.workspaces.find((space) => space.id === target.workspaceID);
        if (!taskName.trim()) throw new Error(tr('Enter a task name.'));
        if (!space || space.panes.length > 194 || (space.taskAreas?.length ?? 0) >= 50)
          throw new Error(
            tr('Make room for a task and its four tool views before creating a checkout.'),
          );
      }
      const result = await window.viewer.gitWorktrees({
        kind: 'create',
        catalogID: catalog.id,
        target,
        checkout,
        destination,
      });
      if (result.kind !== 'created') throw new Error(tr('Viewer couldn’t create the worktree.'));
      const previous = catalogRef.current;
      catalogRef.current = result.catalog;
      if (mounted.current) {
        setCatalog(result.catalog);
        setSelectedID(result.worktreeID);
        if (taskMode) setCreatedCheckout(result.worktreeID);
        else setCreating(false);
      }
      if (previous)
        void window.viewer
          .gitWorktrees({ kind: 'release', catalogID: previous.id })
          .catch(() => {});
      const paneID = await workspace.openWorktree(target, {
        catalogID: result.catalog.id,
        worktreeID: result.worktreeID,
      });
      if (taskMode) await finishTask(paneID);
      else workspace.openGitChanges(result.entry.path, paneID);
      if (mounted.current) onClose();
    } catch (value) {
      if (mounted.current) setError(errorText(value));
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  // Finder keys: ↑ ↓ Home End and letters choose, Return or ⌘↓ opens, as a double-click does
  const listKeys = useListKeys({
    labels: visible.map(worktreeLabel),
    active: visible.findIndex((tree) => tree.id === selected?.id),
    select: (index) => {
      setSelectedID(visible[index]!.id);
      document
        .getElementById(`worktree-${visible[index]!.id}`)
        ?.scrollIntoView({ block: 'nearest' });
    },
    open: (index) => void open(false, visible[index]!.id),
  });
  return (
    <Dialog
      title={
        taskMode
          ? tr('New Task from Branch')
          : creating
            ? tr('Create Worktree')
            : tr('Open Worktree')
      }
      wide
      className="worktrees-dialog"
      onClose={() => {
        if (!pending.current) onClose();
      }}
    >
      {!creating && !partialTask && (
        <div className="worktrees-controls">
          <input
            type="search"
            aria-label={tr('Find worktree')}
            placeholder={tr('Find branch or folder')}
            data-autofocus
            maxLength={200}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <IconButton
            icon="refresh"
            label={tr('Refresh worktrees')}
            disabled={loading || busy}
            onClick={() => {
              setLoading(true);
              setReload((value) => value + 1);
            }}
          />
          <button
            type="button"
            disabled={busy || loading || !catalog?.branches?.length || !!catalog.creationProblem}
            onClick={() => {
              setError('');
              setCreating(true);
            }}
          >
            {tr('Create Worktree…')}
          </button>
        </div>
      )}
      <p className="worktrees-repository" title={catalog?.repository ?? target.directory}>
        <PathLabel path={catalog?.repository ?? target.directory} />
      </p>
      {error && (
        <p className="worktrees-error" role="alert">
          {trMessage(error)}
        </p>
      )}
      {partialTask && (
        <div className="worktree-create">
          <p>
            {tr(
              'The checkout and task were kept. Finish opening their tools without creating another checkout.',
            )}
          </p>
          <button
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void workspace
                .setupTaskArea(partialTask)
                .then(onClose)
                .catch((value) => setError(errorText(value)))
                .finally(() => setBusy(false));
            }}
          >
            {tr('Finish Task Setup')}
          </button>
        </div>
      )}
      {createdCheckout && !partialTask && (
        <div className="worktree-create">
          <p>{tr('The checkout was created. Open it to finish setting up the task.')}</p>
          <footer>
            <button disabled={busy} onClick={onClose}>
              {tr('Cancel')}
            </button>
            <button disabled={busy} onClick={() => void open(false, createdCheckout)}>
              {tr('Finish Task Setup')}
            </button>
          </footer>
        </div>
      )}
      {!createdCheckout && !partialTask && creating && (!catalog || catalog.creationProblem) && (
        <>
          <p role="status" className="worktrees-creation-problem">
            {loading ? tr('Loading worktrees…') : trMessage(catalog?.creationProblem)}
          </p>
          <footer>
            <button onClick={onClose}>{tr('Cancel')}</button>
            <button
              disabled={loading}
              onClick={() => {
                setLoading(true);
                setReload((value) => value + 1);
              }}
            >
              {tr('Try Again')}
            </button>
          </footer>
        </>
      )}
      {!createdCheckout && !partialTask && creating && catalog && !catalog.creationProblem ? (
        <CreateWorktree
          key={catalog.id}
          catalog={catalog}
          busy={busy}
          task={taskMode ? { name: taskName, change: setTaskName } : undefined}
          create={create}
          cancel={taskMode ? onClose : () => setCreating(false)}
          show={(id) => {
            if (taskMode) {
              void open(false, id);
              return;
            }
            setSelectedID(id);
            setSearch('');
            setCreating(false);
          }}
        />
      ) : (
        !partialTask &&
        !creating && (
          <>
            {catalog?.creationProblem && (
              <p className="worktrees-creation-problem">{trMessage(catalog.creationProblem)}</p>
            )}
            <div
              className="worktrees-list"
              ref={list}
              role="listbox"
              aria-label={tr('Repository worktrees')}
              aria-busy={loading}
              tabIndex={0}
              aria-activedescendant={selected ? `worktree-${selected.id}` : undefined}
              onKeyDown={listKeys}
            >
              {visible.map((tree) => (
                <button
                  type="button"
                  role="option"
                  aria-selected={tree.id === selected?.id}
                  id={`worktree-${tree.id}`}
                  key={tree.id}
                  tabIndex={-1}
                  className="worktree-option"
                  onClick={() => {
                    setSelectedID(tree.id);
                    list.current?.focus();
                  }}
                  onDoubleClick={() => void open(false, tree.id)}
                >
                  <span className="worktree-branch">{worktreeLabel(tree)}</span>
                  <PathLabel className="worktree-location" path={tree.path} />
                  <span className="worktree-state">
                    {tree.path === catalog?.currentPath
                      ? tr('Current checkout')
                      : tree.bare
                        ? tr('Bare')
                        : tree.prunable !== undefined
                          ? tr('Folder missing')
                          : !tree.available
                            ? tr('Can’t open')
                            : tr('Checkout')}
                    {tree.locked !== undefined ? tr(' · Locked') : ''}
                  </span>
                </button>
              ))}
              {!visible.length && (
                <p className="worktrees-empty">
                  {loading
                    ? tr('Reading existing worktrees…')
                    : search
                      ? tr('No worktrees match.')
                      : tr('No registered checkouts found.')}
                </p>
              )}
            </div>
            {selected && (
              <section className="worktree-inspection" aria-label={tr('Selected checkout')}>
                <strong>{worktreeLabel(selected)}</strong>
                <PathField className="worktree-inspection-path" path={selected.path} />
                {!selected.available ? (
                  <p>{trMessage(selected.problem)}</p>
                ) : status?.error ? (
                  <p className="worktrees-error" role="status">
                    {trMessage(status.error)}
                  </p>
                ) : status?.snapshot ? (
                  <p role="status">
                    {status.snapshot.changes.length
                      ? plural(status.snapshot.changes.length, 'change')
                      : tr('Clean')}
                    {status.snapshot.ahead
                      ? tr(' · {ahead} ahead', { ahead: status.snapshot.ahead })
                      : ''}
                    {status.snapshot.behind
                      ? tr(' · {behind} behind', { behind: status.snapshot.behind })
                      : ''}
                    {selected.commit
                      ? ` · ${selected.commit.slice(0, 8)}`
                      : tr(' · No commits yet')}
                  </p>
                ) : (
                  <p role="status">{tr('Reading checkout status…')}</p>
                )}
                {selected.locked !== undefined && (
                  <p>
                    {tr('Locked')}
                    {selected.locked ? `: ${selected.locked}` : ''}
                  </p>
                )}
              </section>
            )}
            <div className="worktrees-preferences">
              <label>
                <input
                  type="checkbox"
                  checked={enabled}
                  disabled={busy}
                  onChange={(event) => {
                    const enabled = event.target.checked;
                    void window.viewer
                      .settingsPatch(
                        [{ path: 'settings.git.enabled', value: enabled }],
                        getState().settings.revision,
                      )
                      .then(receiveSettings)
                      .catch((error) => {
                        if (mounted.current) setError(errorText(error));
                      });
                  }}
                />
                {tr('Show Git status in files planes')}
              </label>
              <p>
                {tr(
                  'Views of one checkout share files and staging. Each view keeps its own navigation.',
                )}
              </p>
            </div>
            <footer>
              {existing > 0 && (
                <button
                  type="button"
                  disabled={busy || loading || !selected?.available}
                  onClick={() => {
                    void open(true);
                  }}
                >
                  {tr('Another View Beside')}
                </button>
              )}
              <button type="button" disabled={busy} onClick={onClose}>
                {tr('Cancel')}
              </button>
              <button
                type="button"
                className="primary"
                disabled={busy || loading || !selected?.available}
                onClick={() => {
                  void open();
                }}
              >
                {busy ? tr('Opening…') : existing ? tr('Show Existing Plane') : tr('Open Beside')}
              </button>
            </footer>
          </>
        )
      )}
    </Dialog>
  );
}
