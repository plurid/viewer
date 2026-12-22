import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import { parse, type ParseError } from 'jsonc-parser';
import {
  workflowDefinitionSchema,
  workflowUsesSelection,
  type WorkflowDocument,
  type WorkflowReply,
  type WorkflowRun,
} from '@/domain/automation/workflows';
import type { ActionContext } from '@/domain/services';
import { activeWorkspace } from '@/renderer/state/store';
import { useWorkspace } from '@/renderer/workspace/context';
import { Dialog, Loading, PathField } from '@/renderer/ui/primitives';
import { baseName } from '@/domain/workspaces/planes';
import { Disclosure } from '@/renderer/ui/Disclosure';
import { reviewOperationPlan } from '@/renderer/ui/operations/OperationReview';
import { WorkflowArtifact } from './WorkflowArtifact';
import { WatchRuleControls } from './WatchRules';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import type { WatchRule } from '@/domain/automation/watch-rules';
import { errorMessage } from '@/domain/errors';
import { errorText } from '@/renderer/ui/error-text';
import { sendWindowEvent, useWindowEvent } from '@/renderer/app/window-events';
import { statusLabel } from '@/renderer/ui/status-labels';
import { plural } from '@/domain/plural';

function documentReply(reply: WorkflowReply): WorkflowDocument {
  if (!reply || typeof reply !== 'object' || Array.isArray(reply) || !('root' in reply))
    throw new Error(tr('Viewer couldn’t open the workflow definition.'));
  return reply;
}
function runReply(reply: WorkflowReply): WorkflowRun {
  if (!reply || typeof reply !== 'object' || Array.isArray(reply) || !('status' in reply))
    throw new Error(tr('Viewer couldn’t open the workflow run.'));
  return reply;
}
export function WorkflowControls() {
  const workspace = useWorkspace();
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [document, setDocument] = useState<WorkflowDocument>(),
    [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [selected, setSelected] = useState<string>(),
    [run, setRun] = useState<WorkflowRun>();
  const [bindings, setBindings] = useState<Record<string, string>>({}),
    [editor, setEditor] = useState<string>();
  const [template, setTemplate] = useState<
    'inspect' | 'compare' | 'copy' | 'inspect-selection' | 'copy-selection'
  >('inspect');
  const [context, setContext] = useState<ActionContext>();
  const [notice, setNotice] = useState<WatchRule>();
  const perform = async (work: () => Promise<void>) => {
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
  useWindowEvent('viewer:workflows', (detail) => {
    const space = activeWorkspace();
    setContext({
      workspaceID: space.id,
      paneID: detail.context?.paneID ?? 'workflow',
      rootID: detail.context?.paneID
        ? (workspace.rootID(detail.context.paneID) ?? 'workflow')
        : 'workflow',
      actor: 'user',
      sources: detail.context?.selection.map((file) => file.path) ?? [],
    });
    setOpen(true);
    setError('');
    if (detail.runID) setSelected(detail.runID);
    if (detail.file)
      void window.viewer
        .workflow({ kind: 'read', file: detail.file })
        .then((reply) => {
          setDocument(documentReply(reply));
          setBindings({});
          setEditor(undefined);
          setSelected(undefined);
        })
        .catch((error) => setError(error.message));
  });
  useEffect(
    () =>
      window.viewer.onEvent((event) => {
        if (
          event.type === 'watch-rule' &&
          (!event.rule.enabled || event.rule.runStatus === 'waiting-review')
        )
          setNotice(event.rule);
      }),
    [],
  );
  useEffect(() => {
    if (!open) return;
    let alive = true,
      timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const list = await window.viewer.workflow({ kind: 'list' });
        if (!Array.isArray(list)) throw new Error(tr('Viewer couldn’t read the workflow history.'));
        if (alive) setRuns(list);
        if (selected) {
          const result = runReply(await window.viewer.workflow({ kind: 'get', id: selected }));
          if (alive) setRun(result);
        }
      } catch (error) {
        if (alive) setError(errorText(error));
      }
      if (alive) timer = setTimeout(() => void refresh(), 1500);
    };
    void refresh();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [open, selected]);
  const select = (id?: string) => {
    setSelected(id);
    setRun(undefined);
  };
  if (!open)
    return notice ? (
      <div className="bar project-file-notice watch-rule-notice" role="status">
        <span>
          {notice.name} ·{' '}
          {notice.enabled ? tr('Changes ready for review') : tr('Watch rule paused')}
        </span>
        <button
          onClick={() => {
            sendWindowEvent('viewer:workflows', { runID: notice.runID });
            setNotice(undefined);
          }}
        >
          {tr('Review')}
        </button>
        <button onClick={() => setNotice(undefined)}>{tr('Dismiss')}</button>
      </div>
    ) : null;
  const current = run && run.id === selected ? run : undefined;
  const read = async (file: string) => {
    setDocument(documentReply(await window.viewer.workflow({ kind: 'read', file })));
    setBindings({});
    setEditor(undefined);
    select();
  };
  const choose = async (mode: 'open' | 'create') => {
    const file = await window.viewer.workflow({ kind: 'choose', mode });
    if (typeof file !== 'string') return;
    if (mode === 'open') {
      await read(file);
      return;
    }
    const inspect = template === 'inspect' || template === 'inspect-selection';
    const selection = template.endsWith('-selection');
    const definition = workflowDefinitionSchema.parse({
      version: 1,
      id: crypto.randomUUID(),
      name: inspect
        ? selection
          ? tr('Inspect selection')
          : tr('Inspect files')
        : template === 'compare'
          ? tr('Compare folders')
          : selection
            ? tr('Inspect and copy selection')
            : tr('Inspect and copy'),
      bindings: inspect ? [] : [{ name: 'destination', label: tr('Destination folder') }],
      inputs: {
        source: { path: '.' },
        ...(inspect ? {} : { destination: { binding: 'destination', path: '.' } }),
      },
      steps:
        template === 'compare'
          ? [
              {
                id: 'compare',
                kind: 'compare',
                left: { kind: 'input', name: 'source' },
                right: { kind: 'input', name: 'destination' },
              },
            ]
          : [
              {
                id: 'inspect',
                kind: 'inspect',
                sources: [selection ? { kind: 'selection' } : { kind: 'input', name: 'source' }],
              },
              ...(template === 'copy' || template === 'copy-selection'
                ? [
                    {
                      id: 'copy',
                      kind: 'copy',
                      needs: ['inspect'],
                      sources: [{ kind: 'step', id: 'inspect' }],
                      destination: { kind: 'input', name: 'destination' },
                    },
                  ]
                : []),
            ],
    });
    try {
      setDocument(
        documentReply(
          await window.viewer.workflow({ kind: 'save', file, revision: '', definition }),
        ),
      );
    } catch (error) {
      if (errorMessage(error).includes('changed on disk'))
        throw new Error(
          tr(
            'This folder already has a workflow. Open it with Open Workflow…, or choose another folder.',
          ),
        );
      throw error;
    }
    setBindings({});
    setEditor(undefined);
    select();
  };
  return (
    <Dialog
      wide
      title={tr('Workflows')}
      className="workflow-dialog"
      onClose={() => !busy && setOpen(false)}
    >
      <div className="dialog-body workflow-body">
        <div className="settings-actions">
          <button disabled={busy} onClick={() => void perform(() => choose('open'))}>
            {tr('Open Workflow…')}
          </button>
          {/* a div: a click on its words would open the menu */}
          <div className="workflow-template">
            <span>{tr('New workflow')}</span>
            <ChoiceButton
              label={tr('New workflow')}
              value={template}
              disabled={busy}
              choices={[
                { value: 'inspect', label: tr('Inspect files') },
                { value: 'compare', label: tr('Compare folders') },
                { value: 'copy', label: tr('Inspect and copy') },
                { value: 'inspect-selection', label: tr('Inspect selection') },
                { value: 'copy-selection', label: tr('Inspect and copy selection') },
              ]}
              onChoose={(value) => setTemplate(value as typeof template)}
            />
          </div>
          <button disabled={busy} onClick={() => void perform(() => choose('create'))}>
            {tr('Create…')}
          </button>
        </div>
        {document && (
          <Disclosure
            variant="row"
            className="workflow-definition"
            aria-label={tr('Workflow definition')}
            open={!selected}
            summary={<strong>{document.definition.name}</strong>}
            meta={baseName(document.file)}
          >
            <div className="workflow-definition-content">
              <PathField className="muted" path={document.file} />
              <ol className="workflow-steps">
                {document.definition.steps.map((step) => (
                  <li key={step.id}>
                    <strong>{step.id}</strong>
                    <span>
                      {step.kind}
                      {step.needs.length
                        ? tr(' · after {needs}', { needs: step.needs.join(', ') })
                        : ''}
                    </span>
                  </li>
                ))}
              </ol>
              {workflowUsesSelection(document.definition) && (
                <p className="muted">
                  {context?.sources.length
                    ? tr('{count} selected files', { count: context.sources.length })
                    : tr(
                        'Select files in a folder, then open Workflows to run this selection manually.',
                      )}
                </p>
              )}
              {document.definition.bindings.map((binding) => (
                <div className="project-control-row" key={binding.name}>
                  <span>
                    {binding.label}
                    <small className="muted">
                      {bindings[binding.name] ?? tr('Choose a folder on this Mac')}
                    </small>
                  </span>
                  <button
                    disabled={busy}
                    onClick={() =>
                      void perform(async () => {
                        const folder = await window.viewer.chooseFolder();
                        if (folder) setBindings((old) => ({ ...old, [binding.name]: folder }));
                      })
                    }
                  >
                    {tr('Choose Folder…')}
                  </button>
                </div>
              ))}
              <div className="settings-actions">
                <button
                  className="primary"
                  disabled={
                    busy ||
                    editor !== undefined ||
                    (workflowUsesSelection(document.definition) && !context?.sources.length) ||
                    document.definition.bindings.some((binding) => !bindings[binding.name])
                  }
                  onClick={() =>
                    void perform(async () => {
                      if (!context)
                        throw new Error(tr('Open Workflows from the active workspace.'));
                      const started = runReply(
                        await window.viewer.workflow({
                          kind: 'start',
                          file: document.file,
                          revision: document.revision,
                          bindings,
                          context,
                        }),
                      );
                      select(started.id);
                      setRun(started);
                    })
                  }
                >
                  {tr('Run Workflow')}
                </button>
                <button
                  disabled={busy}
                  onClick={() => setEditor(JSON.stringify(document.definition, null, 2))}
                >
                  {tr('Edit Definition')}
                </button>
                <button disabled={busy} onClick={() => void perform(() => read(document.file))}>
                  {tr('Reload File')}
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void perform(async () => {
                      const folder = await window.viewer.chooseFolder(document.root);
                      if (folder !== document.root && folder)
                        throw new Error(
                          tr('Choose the workflow folder: {root}', { root: document.root }),
                        );
                    })
                  }
                >
                  {tr('Allow Workflow Folder…')}
                </button>
              </div>
              {editor !== undefined && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void perform(async () => {
                      const errors: ParseError[] = [];
                      const value = parse(editor, errors, {
                        allowTrailingComma: true,
                        disallowComments: false,
                      });
                      if (errors.length) throw new Error(tr('Fix the JSONC syntax before saving.'));
                      const definition = workflowDefinitionSchema.parse(value);
                      setDocument(
                        documentReply(
                          await window.viewer.workflow({
                            kind: 'save',
                            file: document.file,
                            revision: document.revision,
                            definition,
                          }),
                        ),
                      );
                      setEditor(undefined);
                      select();
                    });
                  }}
                >
                  <label className="field-label">
                    {tr('Workflow JSONC')}
                    <textarea
                      className="workflow-editor"
                      spellCheck={false}
                      rows={14}
                      value={editor}
                      onChange={(event) => setEditor(event.target.value)}
                      disabled={busy}
                    />
                  </label>
                  <div className="settings-actions">
                    <button type="button" disabled={busy} onClick={() => setEditor(undefined)}>
                      {tr('Cancel Editing')}
                    </button>
                    <button type="submit" disabled={busy}>
                      {tr('Save Definition')}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </Disclosure>
        )}
        <WatchRuleControls
          document={document}
          bindings={bindings}
          disabled={busy || editor !== undefined}
          openRun={select}
          reviewDefinition={async (rule) => {
            await read(rule.scope.file);
            setBindings(rule.scope.bindings);
          }}
        />
        <section aria-label={tr('Workflow runs')}>
          <h3>{tr('Runs')}</h3>
          {!runs.length && <p className="muted">{tr('No workflow runs yet.')}</p>}
          {runs.map((item) => (
            <button
              className="workflow-run-choice"
              key={item.id}
              aria-pressed={selected === item.id}
              onClick={() => select(item.id)}
            >
              <strong>{item.definition.name}</strong>
              <span>
                {statusLabel(item.status)} · {new Date(item.created).toLocaleString()}
              </span>
            </button>
          ))}
        </section>
        {selected && !current && <Loading label={tr('Opening run…')} />}
        {current && (
          <section aria-label={tr('Selected run')} className="workflow-run">
            <h3>
              {current.definition.name} · {statusLabel(current.status)}
            </h3>
            {current.error && (
              <p className="error" role="alert">
                {trMessage(current.error)}
              </p>
            )}
            <ol className="workflow-steps">
              {current.steps.map((record) => (
                <li key={record.id}>
                  <div className="project-control-row">
                    <strong>{record.id}</strong>
                    <span>{statusLabel(record.status)}</span>
                  </div>
                  {record.error && (
                    <p className="error" role="alert">
                      {trMessage(record.error)}
                    </p>
                  )}
                  {record.status === 'waiting-review' && record.taskID && (
                    <button
                      className="primary"
                      disabled={busy}
                      onClick={() =>
                        void perform(async () => {
                          if (record.kind === 'copy' || record.kind === 'convert') {
                            const plan = await window.viewer.operationPlan({
                              kind: 'get',
                              id: record.taskID!,
                            });
                            if (Array.isArray(plan))
                              throw new Error(tr('This task is gone. Run the step again.'));
                            reviewOperationPlan(plan);
                          } else sendWindowEvent('viewer:tasks', record.taskID);
                          setOpen(false);
                        })
                      }
                    >
                      {tr('Review')}{' '}
                      {record.kind === 'copy'
                        ? tr('copy')
                        : record.kind === 'convert'
                          ? tr('export')
                          : tr('recipe')}
                      …
                    </button>
                  )}
                  {record.artifact !== undefined && <WorkflowArtifact value={record.artifact} />}
                  {record.outputs.length > 0 && (
                    <small className="muted">{plural(record.outputs.length, 'output')}</small>
                  )}
                </li>
              ))}
            </ol>
            <div className="settings-actions">
              <button
                disabled={busy || !['waiting-review', 'paused'].includes(current.status)}
                onClick={() =>
                  void perform(async () =>
                    setRun(
                      runReply(await window.viewer.workflow({ kind: 'resume', id: current.id })),
                    ),
                  )
                }
              >
                {tr('Resume Workflow')}
              </button>
              <button
                disabled={busy || !['running', 'waiting-review', 'paused'].includes(current.status)}
                onClick={() =>
                  void perform(async () =>
                    setRun(
                      runReply(await window.viewer.workflow({ kind: 'cancel', id: current.id })),
                    ),
                  )
                }
              >
                {tr('Cancel Run')}
              </button>
              <button
                disabled={busy || !['completed', 'failed', 'cancelled'].includes(current.status)}
                onClick={() =>
                  void perform(async () => {
                    await window.viewer.workflow({ kind: 'remove', id: current.id });
                    select();
                  })
                }
              >
                {tr('Remove Run History')}
              </button>
            </div>
          </section>
        )}
        {busy && <Loading label={tr('Updating workflow…')} />}
        {error && (
          <p className="error" role="alert">
            {trMessage(error)}
          </p>
        )}
      </div>
    </Dialog>
  );
}
