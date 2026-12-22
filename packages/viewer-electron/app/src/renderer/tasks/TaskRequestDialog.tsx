import { tr, trMessage } from '@/domain/language/text';
import { createTaskLabel } from '@/domain/agents/review';
import { useEffect, useRef, useState } from 'react';
import { taskWorkflowInputSchema, type AgentTaskResult } from '@/domain/agents/task-workflow';
import type { TaskWorkflowDraft } from '@/domain/command-line/task';
import { errorText } from '@/renderer/ui/error-text';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { Dialog, PathField } from '@/renderer/ui/primitives';
import { announce, useViewer } from '@/renderer/state/store';
import './tasks.css';

/** Model output fills ordinary fields. Only a validated typed request reaches desktop;
 * the form yields its modal before the native confirmation and live canvas handoff. */
export function TaskRequestDialog({
  initial,
  onClose,
  openFolder,
}: {
  initial: TaskWorkflowDraft;
  onClose(): void;
  openFolder(path: string): Promise<void>;
}) {
  const workspaces = useViewer((state) => state.saved.workspaces);
  const [draft, setDraft] = useState<TaskWorkflowDraft>(() => {
    const matches = workspaces.filter(
      (space) =>
        space.id === initial.workspace ||
        space.name.normalize('NFC') === initial.workspace?.normalize('NFC'),
    );
    const exact = workspaces.find((space) => space.id === initial.workspace);
    return {
      ...initial,
      workspace: exact?.id ?? (matches.length === 1 ? matches[0]!.id : initial.workspace),
    };
  });
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [partial, setPartial] = useState<AgentTaskResult>();
  const submitting = useRef(false),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const change = (patch: TaskWorkflowDraft) => {
    setDraft((value) => ({ ...value, ...patch }));
    setError('');
  };
  const valid = taskWorkflowInputSchema.safeParse(draft);
  const validation =
    !valid.success &&
    draft.name?.trim() &&
    draft.repo?.trim() &&
    draft.branch?.trim() &&
    draft.path?.trim()
      ? valid.error.issues[0]?.message
      : undefined;
  const submit = async () => {
    if (!valid.success || submitting.current || partial) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      // The desktop may deliver the task to this window. Leave no open modal in its way.
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const result = await window.viewer.createTask(valid.data);
      if (!mounted.current) return;
      if (result.kind === 'created') {
        announce(tr('Created task “{name}”. Its terminal is stopped.', { name: valid.data.name }));
        onClose();
      } else if (result.kind === 'failed') {
        setError(result.error);
        setPartial(result.result);
      } else setError(tr('Canceled. Your choices are still here to edit.'));
    } catch (error) {
      if (mounted.current) setError(errorText(error));
    } finally {
      submitting.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  if (busy)
    return (
      <p className="task-request-progress" role="status">
        {tr('Preparing the task… Confirm in the dialog to continue.')}
      </p>
    );
  const choices: { value: string; label: string; detail?: string }[] = workspaces.map((space) => ({
    value: space.id,
    label: space.name,
  }));
  if (draft.workspace && !workspaces.some((space) => space.id === draft.workspace))
    choices.unshift({
      value: draft.workspace,
      label: tr('Workspace not found'),
      detail: tr('Choose another workspace'),
    });
  return (
    <Dialog title={tr('Create Branch Task')} onClose={onClose} className="task-request-dialog">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="task-request-fields">
          <p className="muted">
            {tr(
              'Check these, then Viewer creates a worktree with its folder, note, terminal and Git changes.',
            )}
          </p>
          <label className="field-label">
            {tr('Task name')}
            <input
              data-autofocus
              aria-label={tr('Task name')}
              value={draft.name ?? ''}
              maxLength={100}
              required
              disabled={!!partial}
              onChange={(event) => change({ name: event.target.value })}
            />
          </label>
          <label className="field-label">
            {tr('Repository')}
            <input
              aria-label={tr('Task repository')}
              value={draft.repo ?? ''}
              maxLength={32768}
              required
              spellCheck={false}
              disabled={!!partial}
              onChange={(event) => change({ repo: event.target.value })}
            />
          </label>
          <div className="field-label">
            <span>{tr('Workspace')}</span>
            <ChoiceButton
              label={tr('Task workspace')}
              value={draft.workspace ?? ''}
              choices={choices}
              disabled={!!partial}
              onChoose={(workspace) => change({ workspace })}
            />
          </div>
          <div className="task-actions" role="group" aria-label={tr('Task branch mode')}>
            <button
              type="button"
              aria-pressed={!draft.existing}
              disabled={!!partial}
              onClick={() => change({ existing: false })}
            >
              {tr('New Branch')}
            </button>
            <button
              type="button"
              aria-pressed={!!draft.existing}
              disabled={!!partial}
              onClick={() => change({ existing: true, base: undefined })}
            >
              {tr('Existing Branch')}
            </button>
          </div>
          <label className="field-label">
            {draft.existing ? tr('Existing branch name') : tr('New branch name')}
            <input
              aria-label={tr('Task branch')}
              value={draft.branch ?? ''}
              maxLength={1024}
              required
              spellCheck={false}
              disabled={!!partial}
              onChange={(event) => change({ branch: event.target.value })}
            />
          </label>
          {!draft.existing && (
            <label className="field-label">
              {tr('Base branch')}
              <input
                aria-label={tr('Task base branch')}
                value={draft.base ?? ''}
                placeholder={tr('HEAD')}
                maxLength={1024}
                spellCheck={false}
                disabled={!!partial}
                onChange={(event) => change({ base: event.target.value || undefined })}
              />
              <small className="muted">
                {tr(
                  'Leave empty to use the repository’s current revision. Choose a local branch by name.',
                )}
              </small>
            </label>
          )}
          <label className="field-label">
            {tr('New worktree folder')}
            <input
              aria-label={tr('Task worktree folder')}
              value={draft.path ?? ''}
              maxLength={32768}
              required
              spellCheck={false}
              disabled={!!partial}
              onChange={(event) => change({ path: event.target.value })}
            />
            <small className="muted">
              {tr('Use an absolute path to a new folder inside an existing parent.')}
            </small>
          </label>
          <p className="muted">
            {tr(
              'The terminal stays stopped until you start it. Creating the task doesn’t run the repository’s hooks or filters.',
            )}
          </p>
          {error && (
            <p className="error" role="alert">
              {trMessage(error)}
            </p>
          )}
          {!error && validation && (
            <p className="error" role="status">
              {validation}
            </p>
          )}
          {partial && (
            <div className="task-request-recovery">
              <strong>{tr('Check the worktree Viewer kept before you try again')}</strong>
              <PathField path={partial.path} />
              <p>
                {partial.stage === 'worktree-created'
                  ? tr('Setup stopped at opening the task. Viewer keeps any files already created.')
                  : tr(
                      'Setup stopped at creating the worktree. Viewer keeps any files already created.',
                    )}
              </p>
            </div>
          )}
        </div>
        <footer>
          <button type="button" onClick={onClose}>
            {partial ? tr('Close') : tr('Cancel')}
          </button>
          {partial?.stage === 'worktree-created' ? (
            <button
              type="button"
              onClick={() =>
                void openFolder(partial.path)
                  .then(onClose)
                  .catch((error: unknown) => setError(errorText(error)))
              }
            >
              {tr('Open Worktree Folder')}
            </button>
          ) : (
            !partial && (
              <button type="submit" className="primary" disabled={!valid.success}>
                {tr(createTaskLabel)}…
              </button>
            )
          )}
        </footer>
      </form>
    </Dialog>
  );
}
