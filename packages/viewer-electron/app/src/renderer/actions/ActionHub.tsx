import { countedText, tr, trMessage } from '@/domain/language/text';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { ActionContext, ActionPlan, ActionRequest, ActionRecipe } from '@/domain/services';
import { activeWorkspace, report, useViewer } from '@/renderer/state/store';
import { useWorkspace } from '@/renderer/workspace/context';
import { Dialog, Empty, IconButton, Loading, NameDialog } from '@/renderer/ui/primitives';
import { useModelPermission } from '@/renderer/ui/models/ModelDataPermission';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { modelDataLabels, modelPermissionCovers } from '@/domain/models/permissions';
import type { CheckpointEstimate } from '@/domain/operations/change-plan';
import { pathFromInput, pathInputText, pathText } from '@/domain/files/path-label';
import { useHome } from '@/renderer/ui/PathLabel';
import { formatBytes } from '@/domain/files/entries';
import { baseName } from '@/domain/workspaces/planes';
import { planOrigin } from './commands';
import { errorText } from '@/renderer/ui/error-text';
import { onWindowEvent } from '@/renderer/app/window-events';
import { plural } from '@/domain/plural';
import { statusLabel } from '@/renderer/ui/status-labels';
import { NumberField } from '@/renderer/ui/NumberField';
const busy = (plan: ActionPlan) => ['planning', 'applying'].includes(plan.status);
const name = (path: string) => baseName(path);
const selectedText = (count: number) => countedText(count, '{count} selected', '{count} selected');
function destinationParts(path: string) {
  const separator = path.startsWith('/') ? '/' : path.includes('\\') ? '\\' : '/';
  const index = path.lastIndexOf(separator);
  return {
    separator,
    prefix: path.slice(0, index + 1),
    directory: path.slice(0, index) || separator,
    filename: path.slice(index + 1),
  };
}
export function ActionHub() {
  const workspace = useWorkspace();
  const [plans, setPlans] = useState<ActionPlan[]>([]);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [request, setRequest] = useState<{ recipeID: string; context: ActionContext }>();
  const merge = (plan: ActionPlan) =>
    setPlans((old) => {
      const previous = old.find((item) => item.id === plan.id);
      return previous && previous.revision >= plan.revision
        ? old
        : [plan, ...old.filter((item) => item.id !== plan.id)];
    });
  useEffect(() => {
    let alive = true;
    const remove = window.viewer.onEvent((event) => {
      if (event.type === 'action') merge(event.plan);
    });
    void window.viewer
      .actionList()
      .then((value) => {
        if (alive) for (const plan of value) merge(plan);
      })
      .catch(report);
    const stopRequests = onWindowEvent('viewer:action-request', ({ recipeID, context }) => {
      if (!context.paneID || context.workspaceID !== activeWorkspace().id) return;
      const rootID = workspace.rootID(context.paneID);
      if (!rootID) {
        report(
          new Error(tr('That folder is no longer open. Open it, then choose the action again.')),
        );
        return;
      }
      setRequest({
        recipeID,
        context: {
          workspaceID: context.workspaceID,
          paneID: context.paneID,
          rootID,
          actor: 'user',
          sources: context.selection.map((file) => file.path),
        },
      });
    });
    const stopTasks = onWindowEvent('viewer:tasks', (id) => {
      setOpen(true);
      setSelected(id);
    });
    return () => {
      alive = false;
      remove();
      stopRequests();
      stopTasks();
    };
  }, [workspace]);
  const pending = plans.filter((plan) =>
    ['planning', 'review', 'applying', 'partial', 'recovery'].includes(plan.status),
  ).length;
  const plan = plans.find((plan) => plan.id === selected);
  return (
    <>
      {pending > 0 && (
        <button
          className="tasks-button"
          aria-label={tr('Action tasks')}
          onClick={() => setOpen(true)}
        >
          <span>{plans.some(busy) ? tr('Tasks') : tr('Review')}</span>
          <span className="count-badge">{pending}</span>
        </button>
      )}
      {createPortal(
        <>
          {request && (
            <ConfigureTask
              {...request}
              onClose={() => setRequest(undefined)}
              onStart={(id) => {
                setRequest(undefined);
                setOpen(true);
                setSelected(id);
                void window.viewer.actionGet(id).then(merge).catch(report);
              }}
            />
          )}
          {open && !request && (
            <Dialog
              title={trMessage(plan?.title) || tr('Action Tasks')}
              wide
              className="task-dialog"
              onClose={() => setOpen(false)}
            >
              {selected && !plan ? (
                <Loading label={tr('Preparing task…')} />
              ) : plan ? (
                <>
                  <div className="task-context">
                    <button onClick={() => setSelected(undefined)}>{tr('All Tasks')}</button>
                    <span>
                      {selectedText(plan.context.sources.length)} · {planOrigin(plan.context)}
                    </span>
                    <span>{statusLabel(plan.status)}</span>
                  </div>
                  <TaskReview key={plan.id + ':' + plan.revision} plan={plan} />
                </>
              ) : (
                <div className="task-list">
                  {!plans.length ? (
                    <Empty
                      icon="command"
                      title={tr('No action tasks')}
                      detail={tr(
                        'Select files, then choose an action from the context menu or Commands.',
                      )}
                    />
                  ) : (
                    plans.map((item) => (
                      <button key={item.id} onClick={() => setSelected(item.id)}>
                        <strong>{trMessage(item.title)}</strong>
                        <span>
                          {item.rows.length
                            ? plural(item.rows.length, 'change')
                            : selectedText(item.context.sources.length)}
                        </span>
                        <span>{statusLabel(item.status)}</span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </Dialog>
          )}
        </>,
        document.body,
      )}
    </>
  );
}
function ConfigureTask({
  recipeID,
  context,
  onClose,
  onStart,
}: {
  recipeID: string;
  context: ActionContext;
  onClose(): void;
  onStart(id: string): void;
}) {
  const settings = useViewer((state) => state.settings.settings);
  const [chosen, setChosen] = useState(recipeID);
  const recipe: ActionRecipe | undefined = settings.recipes.find((recipe) => recipe.id === chosen);
  const [instructions, setInstructions] = useState('');
  const [recursive, setRecursive] = useState(recipe?.recursive || false);
  const [options, setOptions] = useState<NonNullable<ActionRequest['options']>>({
    template: recipe?.template,
  });
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const provider = settings.providers.find((provider) => provider.id === recipe?.providerID);
  const remote = recipe?.kind !== 'batch-rename' ? provider : undefined;
  const permission = useModelPermission(remote);
  const [approval, setApproval] = useState('');
  const approvalKey = remote && recipe ? `${remote.id}:${remote.endpoint}:${recipe.data}` : '';
  const approved =
    remote && recipe && modelPermissionCovers(permission.permission, remote, recipe.data);
  const action = useRef<HTMLLabelElement>(null);
  // in place of data-autofocus: the dialog, a child, has opened in its effect, which runs first
  useEffect(() => {
    action.current?.querySelector('button')?.focus({ preventScroll: true });
  }, []);
  return (
    <Dialog title={tr('Run Action')} onClose={onClose} className="action-config">
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (!recipe || starting || (remote && !approved && approval !== approvalKey)) return;
          setStarting(true);
          try {
            if (remote && !approved)
              await window.viewer.providerPermissionSet(remote.id, remote.endpoint, recipe.data);
            const id = await window.viewer.actionStart({
              recipeID: recipe.id,
              context: { ...context, recursive },
              instructions,
              options,
            });
            onStart(id);
          } catch (error) {
            setError(errorText(error));
            setStarting(false);
          }
        }}
      >
        <label className="field-label" ref={action}>
          {tr('Action')}
          <ChoiceButton
            label={tr('Action')}
            value={chosen}
            choices={settings.recipes.map((recipe) => ({
              value: recipe.id,
              label: tr(recipe.name),
            }))}
            placeholder={tr('Choose an action')}
            onChoose={(id) => {
              setChosen(id);
              const next = settings.recipes.find((recipe) => recipe.id === id);
              setRecursive(next?.recursive || false);
              setOptions({ template: next?.template });
            }}
          />
        </label>
        {!recipe && (
          <p className="error" role="alert">
            {tr('The recipe “{chosen}” no longer exists. Choose another action.', { chosen })}
          </p>
        )}
        <p className="muted">
          {selectedText(context.sources.length)} ·{' '}
          {context.sources.slice(0, 2).map(name).join(', ')}
          {context.sources.length > 2 && ', …'}
        </p>
        {recipe?.kind === 'batch-rename' ? (
          <div className="batch-fields">
            {(['template', 'prefix', 'suffix', 'find', 'replace'] as const).map((key) => (
              <label className="field-label" key={key}>
                {
                  {
                    template: tr('Filename template'),
                    prefix: tr('Prefix'),
                    suffix: tr('Suffix'),
                    find: tr('Find text'),
                    replace: tr('Replace with'),
                  }[key]
                }
                <input
                  value={options[key] || ''}
                  onChange={(event) => setOptions({ ...options, [key]: event.target.value })}
                />
              </label>
            ))}
            <p className="muted">{tr('Template fields: {name} {extension} {number}')}</p>
            <label className="field-label">
              {tr('Letter case')}
              <ChoiceButton
                label={tr('Letter case')}
                value={options.case || 'keep'}
                choices={[
                  { value: 'keep', label: tr('Keep') },
                  { value: 'lower', label: 'lowercase' },
                  { value: 'upper', label: tr('UPPERCASE') },
                  { value: 'title', label: tr('Title Case') },
                ]}
                onChoose={(value) =>
                  setOptions({
                    ...options,
                    case: value as NonNullable<ActionRequest['options']>['case'],
                  })
                }
              />
            </label>
            <label className="field-label">
              {tr('Number padding')}
              <NumberField
                min={0}
                max={12}
                value={options.padding ?? 0}
                onCommit={(padding) => setOptions({ ...options, padding })}
              />
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={!!options.regex}
                onChange={(event) => setOptions({ ...options, regex: event.target.checked })}
              />{' '}
              {tr('Find with regular expression')}
            </label>
            {options.regex && (
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={!!options.ignoreCase}
                  onChange={(event) => setOptions({ ...options, ignoreCase: event.target.checked })}
                />{' '}
                {tr('Ignore case')}
              </label>
            )}
            <label className="check-row">
              <input
                type="checkbox"
                checked={!!options.metadata}
                onChange={(event) => setOptions({ ...options, metadata: event.target.checked })}
              />{' '}
              {tr('Read document metadata for template fields')}
            </label>
            <label className="field-label">
              {tr('Start numbering at')}
              <NumberField
                min={0}
                value={options.start ?? 1}
                onCommit={(start) => setOptions({ ...options, start })}
              />
            </label>
          </div>
        ) : (
          <>
            <label className="field-label">
              {tr('Additional instructions')}
              <textarea
                rows={4}
                placeholder={recipe?.instructions}
                value={instructions}
                onChange={(event) => setInstructions(event.target.value)}
                maxLength={12000}
              />
            </label>
            <p className="muted">
              {provider
                ? `${provider.name} · ${provider.model} · ${recipe?.data === 'names' ? tr('sends file names only') : tr('sends text read from the files')}`
                : recipe?.kind === 'book-name'
                  ? tr('Reads each book’s title and author from the file. Missing ones stay blank.')
                  : tr('Choose a model for this action in Settings → Actions.')}
            </p>
          </>
        )}
        {remote && recipe && (
          <div className="model-data-permission">
            <p className="muted">
              {tr('This action sends your instructions and {value} to', {
                value: modelDataLabels[recipe.data],
              })}{' '}
              <span className="model-endpoint">{remote.endpoint}</span>.
            </p>
            <label className="check-row">
              <input
                type="checkbox"
                checked={!!approved || approval === approvalKey}
                disabled={starting || permission.loading || !!approved || !!permission.error}
                onChange={(event) => setApproval(event.target.checked ? approvalKey : '')}
              />
              {approved
                ? tr('Data access approved')
                : tr('Allow this data for actions using this provider')}
            </label>
            <p className="muted">
              {tr('You can revoke access in Settings → Models. Revoking stops running requests.')}
            </p>
            {permission.loading && (
              <p role="status" className="muted">
                {tr('Checking permission…')}
              </p>
            )}
            {permission.error && (
              <p role="alert" className="error">
                {trMessage(permission.error)}
              </p>
            )}
          </div>
        )}
        <label className="check-row">
          <input
            type="checkbox"
            checked={recursive}
            onChange={(event) => setRecursive(event.target.checked)}
          />
          {tr('Include subfolders')}
        </label>
        {error && (
          <p className="error" role="alert">
            {trMessage(error)}
          </p>
        )}
        <footer>
          <button type="button" onClick={onClose}>
            {tr('Cancel')}
          </button>
          <button
            className="primary"
            disabled={
              starting ||
              !recipe ||
              (!!remote &&
                (permission.loading ||
                  !!permission.error ||
                  (!approved && approval !== approvalKey)))
            }
          >
            {starting ? tr('Preparing…') : tr('Prepare Changes')}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
function TaskReview({ plan }: { plan: ActionPlan }) {
  const home = useHome();
  const [checkpoint, setCheckpoint] = useState(false);
  const [estimate, setEstimate] = useState<CheckpointEstimate>();
  const [checkpointError, setCheckpointError] = useState('');
  const [edits, setEdits] = useState(() =>
    plan.rows.map((row) => ({ id: row.id, destination: row.destination, approved: row.approved })),
  );
  const [inspect, setInspect] = useState<string>();
  const [editingPath, setEditingPath] = useState<{ id: string; text: string }>();
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [exportAt, setExportAt] = useState<string>();
  const viewport = useRef<HTMLDivElement>(null);
  const discardButton = useRef<HTMLButtonElement>(null);
  const rows = useVirtualizer({
    count: plan.rows.length,
    getScrollElement: () => viewport.current,
    estimateSize: () => 112,
    overscan: 4,
  });
  const review = plan.status === 'review';
  useEffect(() => {
    if (review) discardButton.current?.focus({ preventScroll: true });
  }, [review]);
  const issueAt = (index: number, destination: string) => {
    const row = plan.rows[index];
    return row?.destination === destination ? row.issue : undefined;
  };
  const selected = edits.filter((edit) => edit.approved).length;
  const available = edits.filter((edit, index) => !issueAt(index, edit.destination)).length;
  const checkpointPaths = [
    ...new Set(
      edits.flatMap((edit, index) => (edit.approved ? plan.rows[index]?.source?.path || [] : [])),
    ),
  ];
  const checkpointKey = JSON.stringify(checkpointPaths);
  useEffect(() => {
    // The serialized key keeps an unchanged selection from re-estimating every render.
    const paths = JSON.parse(checkpointKey) as string[];
    if (!checkpoint || !paths.length) {
      setEstimate(undefined);
      return;
    }
    let live = true;
    setEstimate(undefined);
    setCheckpointError('');
    void window.viewer
      .checkpoints({ kind: 'estimate', paths })
      .then((value) => {
        if (live && value && 'supported' in value) setEstimate(value);
      })
      .catch((error: Error) => {
        if (live) setCheckpointError(error.message);
      });
    return () => {
      live = false;
    };
  }, [checkpoint, checkpointKey]);
  const act = async (run: () => Promise<void>) => {
    setWorking(true);
    setError('');
    try {
      await run();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setWorking(false);
    }
  };
  const inspected = plan.rows.find((row) => row.id === inspect);
  return (
    <>
      {plan.error && (
        <p className="inline-warning" role="alert">
          {trMessage(plan.error)}
        </p>
      )}
      {busy(plan) && (
        <Loading
          label={
            plan.status === 'planning' ? tr('Preparing changes…') : tr('Applying approved changes…')
          }
        />
      )}
      {!!plan.summary && <pre className="task-summary">{plan.summary}</pre>}
      {!!plan.rows.length && (
        <>
          <div className="task-selection">
            <label>
              <input
                type="checkbox"
                checked={selected > 0 && selected === available}
                disabled={!review || working || !available}
                onChange={(event) =>
                  setEdits(
                    edits.map((edit, index) => ({
                      ...edit,
                      approved: event.target.checked && !issueAt(index, edit.destination),
                    })),
                  )
                }
              />
              {tr('Select available changes')}
            </label>
            <span>
              {tr('{selected} of {count} selected', { selected, count: plan.rows.length })}
            </span>
          </div>
          <div ref={viewport} className="task-rows">
            <div style={{ height: rows.getTotalSize(), position: 'relative' }}>
              {rows.getVirtualItems().map((virtual) => {
                const row = plan.rows[virtual.index],
                  edit = edits[virtual.index];
                if (!row || !edit) return null;
                const issue = issueAt(virtual.index, edit.destination);
                const destination = destinationParts(edit.destination);
                // a new folder or a summary has no source: its own name, never its kind
                const label = row.source?.name || name(row.destination);
                const fullPath = editingPath?.id === row.id;
                return (
                  <div
                    key={row.id}
                    className="task-row"
                    style={{
                      position: 'absolute',
                      width: '100%',
                      height: virtual.size,
                      transform: `translateY(${virtual.start}px)`,
                    }}
                  >
                    <input
                      type="checkbox"
                      aria-label={tr('Approve {label}', { label })}
                      checked={edit.approved}
                      disabled={!review || !!issue}
                      onChange={(event) =>
                        setEdits(
                          edits.map((value) =>
                            value.id === edit.id
                              ? { ...value, approved: event.target.checked }
                              : value,
                          ),
                        )
                      }
                    />
                    <div>
                      <div className="task-source" title={row.source?.path}>
                        {row.source?.name || tr('Summary export')}
                        <span>
                          {row.completed ? tr('Done') : trMessage(issue) || trMessage(row.error)}
                        </span>
                      </div>
                      <label className="task-destination">
                        <span>{fullPath ? tr('Path') : tr('Name')}</span>
                        <input
                          aria-label={tr('Destination for {label}', { label })}
                          disabled={!review}
                          value={fullPath ? editingPath.text : destination.filename}
                          title={edit.destination}
                          onChange={(event) => {
                            const value = event.target.value;
                            if (
                              !fullPath &&
                              (value.includes('/') ||
                                (destination.separator === '\\' && value.includes('\\')))
                            ) {
                              setError(tr('Use Edit Path to change the folder.'));
                              return;
                            }
                            setError('');
                            if (fullPath) setEditingPath({ id: row.id, text: value });
                            const next = fullPath
                              ? pathFromInput(value, home)
                              : destination.prefix + value;
                            setEdits(
                              edits.map((item) =>
                                item.id === edit.id
                                  ? {
                                      ...item,
                                      destination: next,
                                      approved: item.approved && !issueAt(virtual.index, next),
                                    }
                                  : item,
                              ),
                            );
                          }}
                        />
                      </label>
                      <div className="task-location">
                        <span title={destination.directory}>
                          {tr('In {pathText}', { pathText: pathText(destination.directory, home) })}
                        </span>
                        {review && (
                          <button
                            aria-label={tr('{value} for {label}', {
                              value: fullPath ? tr('Edit Name') : tr('Edit Path'),
                              label,
                            })}
                            onClick={() =>
                              setEditingPath(
                                fullPath
                                  ? undefined
                                  : { id: row.id, text: pathInputText(edit.destination, home) },
                              )
                            }
                          >
                            {fullPath ? tr('Edit Name') : tr('Edit Path')}
                          </button>
                        )}
                      </div>
                    </div>
                    <IconButton
                      icon="info"
                      label={tr('Evidence for {label}', { label })}
                      onClick={() => setInspect(inspect === row.id ? undefined : row.id)}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
      {inspected && (
        <aside className="task-evidence">
          <strong>
            {inspected.source?.name} {tr('· evidence')}
          </strong>
          {inspected.evidence.length ? (
            inspected.evidence.map((source, index) => (
              <p key={index}>
                <span>{source.source}</span>
                <q>{source.text}</q>
              </p>
            ))
          ) : (
            <p>{tr('No document evidence was used.')}</p>
          )}
        </aside>
      )}
      {error && (
        <p className="inline-warning" role="alert">
          {trMessage(error)}
        </p>
      )}
      <footer>
        {review && checkpointPaths.length > 0 && (
          <div className="checkpoint-choice">
            <label className="check-row">
              <input
                type="checkbox"
                checked={checkpoint}
                disabled={working}
                onChange={(event) => setCheckpoint(event.target.checked)}
              />
              {tr('Keep a copy of the originals')}
            </label>
            {checkpoint && (
              <span className="muted">
                {estimate
                  ? tr('{formatBytes} · {formatBytes2} available', {
                      formatBytes: formatBytes(estimate.bytes),
                      formatBytes2: formatBytes(estimate.availableBytes),
                    })
                  : trMessage(checkpointError) || tr('Estimating…')}
              </span>
            )}
            {checkpoint && (
              <span className="muted">
                {tr('Keeps contents and permissions, not Finder tags or ACLs.')}
              </span>
            )}
            {checkpoint &&
              estimate?.issues.map((issue) => (
                <span className="error" key={issue}>
                  {trMessage(issue)}
                </span>
              ))}
          </div>
        )}
        {busy(plan) && (
          <button
            type="button"
            disabled={working}
            onClick={() => void act(() => window.viewer.actionCancel(plan.id))}
          >
            {tr('Cancel Task')}
          </button>
        )}
        {review && (
          <button
            ref={discardButton}
            type="button"
            data-autofocus
            disabled={working}
            onClick={() => void act(() => window.viewer.actionCancel(plan.id))}
          >
            {tr('Discard')}
          </button>
        )}
        {['partial', 'recovery'].includes(plan.status) && (
          <button
            disabled={working}
            onClick={() => void act(() => window.viewer.actionRecover(plan.id))}
          >
            {tr('Review Recovery')}
          </button>
        )}
        {plan.undoable && (
          <button
            disabled={working}
            onClick={() => void act(() => window.viewer.actionUndo(plan.id))}
          >
            {tr('Undo Changes')}
          </button>
        )}
        {plan.summary && review && !plan.rows.length && (
          <button
            disabled={working}
            onClick={() =>
              void act(async () => {
                const folder = await window.viewer.chooseFolder();
                if (folder) setExportAt(folder);
              })
            }
          >
            {tr('Export Summary…')}
          </button>
        )}
        {review && !!plan.rows.length && (
          <button
            className="primary"
            disabled={
              working || !selected || (checkpoint && (!estimate?.supported || !!checkpointError))
            }
            onClick={() =>
              void act(() =>
                window.viewer.actionApply({
                  id: plan.id,
                  revision: plan.revision,
                  rows: edits,
                  checkpoint,
                }),
              )
            }
          >
            {working ? tr('Applying…') : tr('Apply {count}', { count: plural(selected, 'Change') })}
          </button>
        )}
        {!busy(plan) && !plan.rows.length && !plan.summary && (
          <span className="muted">{tr('No file changes')}</span>
        )}
      </footer>
      {exportAt && (
        <NameDialog
          title={tr('Export Summary')}
          initial={tr('Summary.md')}
          action={tr('Review Export')}
          onClose={() => setExportAt(undefined)}
          onSubmit={(filename) =>
            window.viewer.actionExportSummary(plan.id, exportAt + '/' + filename)
          }
        />
      )}
    </>
  );
}
