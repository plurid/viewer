import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import type { CapturedTarget } from '@/domain/automation/actions';
import type { ReceiptSummary } from '@/domain/automation/receipts';
import { errorText } from '@/renderer/ui/error-text';
import { activeWorkspace, useViewer } from '@/renderer/state/store';
import type { WorkspaceController } from '@/renderer/workspace/context';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { Dialog } from '@/renderer/ui/primitives';
import { PathLabel, useHome } from '@/renderer/ui/PathLabel';
import { pathText } from '@/domain/files/path-label';
import { baseName } from '@/domain/workspaces/planes';
import { plural } from '@/domain/plural';
import { receiptOutcome } from './ReceiptPlane';
import { fullDate } from '@/renderer/ui/dates';
import './tasks.css';
export function TasksDialog({
  workspace,
  target,
  onClose,
}: {
  workspace: WorkspaceController;
  target?: CapturedTarget;
  onClose(): void;
}) {
  const space = useViewer(activeWorkspace),
    folders = space.panes.filter((pane) => pane.type === 'folder');
  const home = useHome();
  const [creating, setCreating] = useState(!!target),
    [name, setName] = useState(''),
    [folderID, setFolderID] = useState(target?.paneID ?? folders[0]?.id ?? ''),
    [query, setQuery] = useState(''),
    [history, setHistory] = useState(false),
    [visibleCount, setVisibleCount] = useState(100),
    [receipts, setReceipts] = useState<ReceiptSummary[]>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!history) return;
    let live = true;
    void window.viewer
      .receipts({ kind: 'list' })
      .then((reply) => {
        if (live && reply.kind === 'list') {
          setReceipts(reply.receipts);
          setError(reply.problems.join(' '));
        }
      })
      .catch((value) => {
        if (live) setError(errorText(value));
      });
    return () => {
      live = false;
    };
  }, [history, refresh]);
  const create = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const pane = folders.find((pane) => pane.id === folderID);
      if (!pane) throw new Error(tr('Choose an open files plane.'));
      const rootID = workspace.rootID(pane.id);
      if (!rootID) throw new Error(tr('The folder is still opening. Try again.'));
      await workspace.newTaskArea(
        target?.paneID === pane.id
          ? target
          : {
              workspaceID: space.id,
              rootID,
              paneID: pane.id,
              panePath: pane.path,
              directory: pane.path,
              selection: [],
            },
        name,
      );
      onClose();
    } catch (value) {
      setError(errorText(value));
    } finally {
      setBusy(false);
    }
  };
  const term = query.trim().toLocaleLowerCase(),
    areas =
      space.taskAreas?.filter(
        (area) =>
          !term ||
          (area.name + ' ' + area.checkout.path + ' ' + (area.checkout.branch ?? ''))
            .toLocaleLowerCase()
            .includes(term),
      ) ?? [];
  const filtered = receipts?.filter(
    (receipt) =>
      !term || (receipt.title + ' ' + receipt.directory).toLocaleLowerCase().includes(term),
  );
  return (
    <Dialog
      title={tr('Tasks')}
      onClose={() => {
        if (!busy) onClose();
      }}
      className="tasks-dialog"
    >
      <div className="tasks-dialog-body">
        <div className="tasks-dialog-tabs">
          <button
            aria-pressed={!history}
            onClick={() => {
              setHistory(false);
              setError('');
            }}
          >
            {tr('Task Areas')}
          </button>
          <button
            aria-pressed={history}
            onClick={() => {
              setHistory(true);
              setCreating(false);
              setError('');
            }}
          >
            {tr('Command History')}
          </button>
          <span className="toolbar-spacer" />
          {!history ? (
            <button
              disabled={busy || !folders.length}
              onClick={() => setCreating((value) => !value)}
            >
              {tr('New Task…')}
            </button>
          ) : (
            <button disabled={busy} onClick={() => setRefresh((value) => value + 1)}>
              {tr('Refresh')}
            </button>
          )}
        </div>
        <input
          className="tasks-search"
          type="search"
          data-autofocus
          placeholder={history ? tr('Find command or folder') : tr('Find task, branch or folder')}
          aria-label={history ? tr('Find command receipt') : tr('Find task area')}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setVisibleCount(100);
          }}
        />
        {error && (
          <p className="error" role="alert">
            {trMessage(error)}
          </p>
        )}
        {creating && !history && (
          <form
            className="task-create-form"
            onSubmit={(event) => {
              event.preventDefault();
              void create();
            }}
          >
            <label>
              {tr('Task name')}
              <input
                aria-label={tr('New task name')}
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={100}
                required
              />
            </label>
            {/* a div: a click on its words would open the menu. Each folder by its own name, its
                path under it with home as ~ */}
            <div className="task-checkout-field">
              <span>{tr('Checkout folder')}</span>
              <ChoiceButton
                label={tr('Task checkout folder')}
                value={folderID}
                choices={folders.map((pane) => ({
                  value: pane.id,
                  label: baseName(pane.path) || pane.path,
                  detail: pathText(pane.path, home),
                }))}
                onChoose={setFolderID}
              />
            </div>
            <div className="task-create-actions">
              <button type="button" disabled={busy} onClick={() => setCreating(false)}>
                {tr('Cancel')}
              </button>
              <button className="primary" disabled={busy || !name.trim() || !folderID}>
                {busy ? tr('Creating…') : tr('Create Task Area')}
              </button>
            </div>
          </form>
        )}
        {!history && areas.length === 0 && !creating && (
          <p className="muted">
            {query
              ? tr('No matching task areas.')
              : folders.length
                ? tr(
                    'Create a task from an open folder, then link its notes, conversations, terminals and review tools.',
                  )
                : tr('Open a files plane, then create a task from it.')}
          </p>
        )}
        {!history && !folders.length && areas.length > 0 && (
          <p className="muted">{tr('Open a files plane to create a task.')}</p>
        )}
        {history && !receipts && !error && (
          <p className="muted" role="status">
            {tr('Reading saved receipts…')}
          </p>
        )}
        {history && filtered?.length === 0 && (
          <p className="muted">
            {query
              ? tr('No matching commands.')
              : tr('Commands you run from a folder are listed here.')}
          </p>
        )}
        <div className="tasks-list">
          {history
            ? filtered?.slice(0, visibleCount).map((receipt) => (
                <button
                  key={receipt.id}
                  onClick={() => {
                    workspace.openReceipt(receipt.id, receipt.directory);
                    onClose();
                  }}
                >
                  <strong>{receipt.title}</strong>
                  <small>
                    {receiptOutcome(receipt)} · {fullDate(receipt.started)}
                  </small>
                  <small>
                    <PathLabel path={receipt.directory} />
                  </small>
                </button>
              ))
            : areas.map((area) => (
                <button
                  key={area.id}
                  onClick={() => {
                    workspace.openTaskArea(area.id);
                    onClose();
                  }}
                >
                  <strong>{area.name}</strong>
                  <small>
                    {area.checkout.branch ?? tr('Folder')} ·{' '}
                    {plural(area.members.length, 'linked tool')}
                  </small>
                  <small>
                    <PathLabel path={area.checkout.path} />
                  </small>
                </button>
              ))}
        </div>
        {history && filtered && filtered.length > visibleCount && (
          <button onClick={() => setVisibleCount((count) => count + 100)}>
            {tr('Show {min} More Commands', { min: Math.min(100, filtered.length - visibleCount) })}
          </button>
        )}
      </div>
      <footer>
        <button disabled={busy} onClick={onClose}>
          {tr('Done')}
        </button>
      </footer>
    </Dialog>
  );
}
