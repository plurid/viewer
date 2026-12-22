import { tr, trMessage } from '@/domain/language/text';
import { createTaskLabel } from '@/domain/agents/review';
import { useMemo, useState } from 'react';
import {
  validBranchName,
  worktreeDestination,
  type WorktreeCatalog,
  type WorktreeCreation,
} from '@/domain/comparison/worktrees';
import { pathFromInput, pathInputText } from '@/domain/files/path-label';
import { PathLabel, useHome } from '@/renderer/ui/PathLabel';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { errorText } from '@/renderer/ui/error-text';

export function CreateWorktree({
  catalog,
  busy,
  create,
  show,
  cancel,
  task,
}: {
  catalog: WorktreeCatalog;
  busy: boolean;
  create(checkout: WorktreeCreation['checkout'], destination: string): Promise<void>;
  show(id: string): void;
  cancel(): void;
  task?: { name: string; change(name: string): void };
}) {
  const branches = useMemo(() => catalog.branches ?? [], [catalog.branches]);
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [name, setName] = useState('feature/new-task');
  const [baseID, setBaseID] = useState(catalog.defaultBaseID ?? branches[0]?.id ?? '');
  const [existingID, setExistingID] = useState(
    branches.find((branch) => branch.branch && !branch.worktreeID)?.id ??
      branches.find((branch) => branch.branch)?.id ??
      '',
  );
  const selected = branches.find((branch) => branch.id === (mode === 'new' ? baseID : existingID));
  const suggested = worktreeDestination(
    catalog.repository,
    mode === 'new' ? name : (selected?.branch ?? 'task'),
  );
  const [customDestination, setCustomDestination] = useState<string>();
  const home = useHome();
  const destination = customDestination ?? pathInputText(suggested, home);
  const target = pathFromInput(destination, home);
  const [error, setError] = useState('');
  const occupied = mode === 'existing' && selected?.worktreeID;
  const occupiedPath = catalog.worktrees.find((tree) => tree.id === occupied)?.path;
  const existingName = mode === 'new' && branches.some((branch) => branch.branch === name);
  const invalidName = mode === 'new' && !!name && !validBranchName(name);
  const valid =
    selected && (mode !== 'new' || (validBranchName(name) && !existingName)) && destination.trim();
  return (
    <form
      className="worktree-create"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && !busy && !occupied && (!task || task.name.trim()))
          void create(
            mode === 'new'
              ? { kind: 'new', name, baseID }
              : { kind: 'existing', branchID: existingID },
            target,
          );
      }}
    >
      <div className="worktree-create-fields">
        {task && (
          <label>
            {tr('Task name')}
            <input
              aria-label={tr('Branch task name')}
              value={task.name}
              maxLength={100}
              required
              disabled={busy}
              onChange={(event) => task.change(event.target.value)}
            />
          </label>
        )}
        <div className="worktree-create-mode" role="group" aria-label={tr('Worktree branch')}>
          <button
            type="button"
            aria-pressed={mode === 'new'}
            disabled={busy}
            onClick={() => setMode('new')}
          >
            {tr('New Branch')}
          </button>
          <button
            type="button"
            aria-pressed={mode === 'existing'}
            disabled={busy}
            onClick={() => setMode('existing')}
          >
            {tr('Existing Branch')}
          </button>
        </div>
        {mode === 'new' && (
          <label>
            {tr('Branch name')}
            <input
              autoFocus
              aria-label={tr('New branch name')}
              aria-invalid={invalidName || undefined}
              aria-describedby={invalidName ? 'worktree-branch-error' : undefined}
              value={name}
              maxLength={200}
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
        )}
        {existingName && (
          <p className="worktree-create-warning">
            {tr('That branch already exists. Choose Existing Branch to use it.')}
          </p>
        )}
        {invalidName && (
          <p className="worktree-create-warning" id="worktree-branch-error">
            {tr('Remove spaces or unsupported symbols; for example, feature/my-task.')}
          </p>
        )}
        <label>
          {mode === 'new' ? tr('Start from') : tr('Branch')}
          <ChoiceButton
            label={mode === 'new' ? tr('Base branch') : tr('Existing branch')}
            value={mode === 'new' ? baseID : existingID}
            disabled={busy}
            choices={branches
              .filter((branch) => mode === 'new' || branch.branch)
              .map((branch) => ({
                value: branch.id,
                label: branch.name + (branch.worktreeID ? tr(' · checked out') : ''),
              }))}
            onChoose={mode === 'new' ? setBaseID : setExistingID}
          />
        </label>
        {selected && (
          <p className="worktree-create-revision">
            {tr('{commit} · pinned revision', { commit: selected.commit.slice(0, 12) })}
          </p>
        )}
        {occupied ? (
          <div className="worktree-create-occupied">
            <p>
              {tr('This branch already has a checkout at')}{' '}
              {occupiedPath && <PathLabel path={occupiedPath} />}
            </p>
            <button
              type="button"
              disabled={busy || (!!task && !task.name.trim())}
              onClick={() => show(occupied)}
            >
              {task ? tr('Use Checkout for Task') : tr('Show Worktree')}
            </button>
          </div>
        ) : (
          <>
            <label>
              {tr('Destination')}
              <div className="worktree-create-destination">
                <input
                  aria-label={tr('Worktree destination')}
                  disabled={busy}
                  maxLength={32768}
                  value={destination}
                  title={target}
                  onChange={(event) => setCustomDestination(event.target.value)}
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    void window.viewer
                      .chooseFolder(catalog.repository)
                      .then((parent) => {
                        if (parent)
                          setCustomDestination(
                            pathInputText(
                              parent.replace(/[\\/]+$/, '') + '/' + target.split(/[\\/]/).at(-1),
                              home,
                            ),
                          );
                      })
                      .catch((value) => setError(errorText(value)));
                  }}
                >
                  {tr('Choose Parent…')}
                </button>
              </div>
            </label>
            <p className="worktree-create-hint">
              {task
                ? tr('Opens the checkout, notes, terminal and Git changes together. ')
                : tr('Creates a separate checkout. ')}
              {tr('The destination must be a new folder.')}
            </p>
          </>
        )}
        {error && (
          <p role="alert" className="worktree-create-warning">
            {trMessage(error)}
          </p>
        )}
      </div>
      <footer>
        <button type="button" disabled={busy} onClick={cancel}>
          {task ? tr('Cancel') : tr('Back')}
        </button>
        <button
          type="submit"
          className="primary"
          disabled={busy || !valid || !!occupied || (!!task && !task.name.trim())}
        >
          {busy ? tr('Creating…') : task ? tr(createTaskLabel) : tr('Create and Open')}
        </button>
      </footer>
    </form>
  );
}
