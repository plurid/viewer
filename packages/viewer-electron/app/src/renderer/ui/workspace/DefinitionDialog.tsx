import { countedText, tr, trMessage } from '@/domain/language/text';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { Workspace } from '@/domain/contracts';
import type {
  LayoutProposal,
  WorkspaceDefinitionReply,
} from '@/domain/workspaces/definitions/schema';
import { definitionKeySchema } from '@/domain/workspaces/definitions/schema';
import type { WorkspaceController } from '@/renderer/workspace/context';
import {
  closeDefinedWorkspace,
  resetDefinition,
  saveDefinition,
  workspaceShells,
} from '@/renderer/state/definitions';
import { linkedDefinition } from '@/domain/workspaces/catalog';
import { getState, useViewer } from '@/renderer/state/store';
import { FormField } from '@/renderer/ui/FormField';
import { Dialog, tryAgainLabel } from '@/renderer/ui/primitives';
import { errorText } from '@/renderer/ui/error-text';
import { flushState } from '@/renderer/state/persistence';

export type DefinitionDialogKind = 'close' | 'reset' | 'save' | 'save-as';

export function DefinitionDialog({
  kind,
  workspace,
  controller,
  onClose,
}: {
  kind: DefinitionDialogKind;
  workspace: Workspace;
  controller: WorkspaceController;
  onClose(): void;
}) {
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shells, setShells] = useState(0);
  const [proposal, setProposal] = useState<LayoutProposal>();
  const [memoryProblem, setMemoryProblem] = useState('');
  const [reply, setReply] = useState<WorkspaceDefinitionReply>();
  const [key, setKey] = useState('');
  const [name, setName] = useState(workspace.name);
  const [error, setError] = useState('');
  const preparation = useRef<Promise<WorkspaceDefinitionReply> | undefined>(undefined);
  const prepare = useEffectEvent(async (alive: () => boolean) => {
    if (kind === 'close') {
      await flushState();
      const info = await window.viewer.workspaceDefinitions({
        kind: 'close-info',
        workspaceID: workspace.id,
      });
      if (info.kind !== 'close-info')
        throw new Error(tr('The workspace could not be prepared for closing.'));
      const count = await workspaceShells(workspace);
      if (!alive()) return;
      setMemoryProblem(info.problem ?? '');
      setProposal(info.proposal);
      if (!count && !info.problem && !info.proposal?.excluded.length) {
        const result = info.proposal
          ? await closeDefinedWorkspace(workspace.id, false, { layoutToken: info.proposal.token })
          : await closeDefinedWorkspace(workspace.id);
        // Closing the last plane unmounts this dialog before the replacement is saved.
        // The window still owns the request and ignores a close from a superseded one.
        if (typeof result === 'boolean') {
          onClose();
          return;
        }
        if (!alive()) return;
        setMemoryProblem(result.problem);
      }
      setShells(count);
    } else if (kind === 'reset') {
      const count = await workspaceShells(workspace);
      if (!alive()) return;
      setShells(count);
    } else if (kind === 'save') {
      const result = await (preparation.current ??= saveDefinition(workspace.id));
      if (!alive()) return;
      if (result.kind === 'saved') {
        onClose();
        return;
      }
      setReply(result);
    } else if (kind === 'save-as') {
      await flushState();
      const result = await (preparation.current ??= window.viewer.workspaceDefinitions({
        kind: 'save-as',
        workspaceID: workspace.id,
        order: workspace.panes.map((pane) => pane.id),
      }));
      if (!alive()) return;
      if (result.kind !== 'proposal')
        throw new Error(tr('A definition key could not be proposed.'));
      setKey(result.key);
      setName(result.name);
    }
    if (alive()) setReady(true);
  });
  useEffect(() => {
    let live = true;
    void prepare(() => live).catch((failure) => {
      if (live) {
        setError(errorText(failure));
        setReady(true);
      }
    });
    return () => {
      live = false;
    };
  }, [kind, workspace.id]);
  const definition = useViewer((state) => linkedDefinition(workspace, state.bootstrap.definitions));
  const terminals =
    definition?.planes.filter(
      (item) => item.plane.kind === 'terminal' && item.plane.command !== undefined,
    ).length ?? 0;
  const confirmingSave = kind === 'save' && reply?.kind === 'needs-confirmation';
  const title =
    kind === 'close'
      ? tr('Close workspace?')
      : kind === 'reset'
        ? tr('Reset to definition?')
        : kind === 'save-as'
          ? tr('Save as Definition')
          : confirmingSave
            ? tr('Save over definition?')
            : tr('Save to Definition');
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      if (kind === 'close') {
        const result = proposal
          ? await closeDefinedWorkspace(workspace.id, false, {
              layoutToken: proposal.token,
              layout: proposal.excluded.length
                ? getState().saved.activeWorkspace === workspace.id
                  ? controller.captureLayout()
                  : workspace.layout
                : undefined,
            })
          : await closeDefinedWorkspace(workspace.id, !!memoryProblem);
        if (typeof result !== 'boolean') {
          setMemoryProblem(result.problem);
          return;
        }
        if (!result) return;
      } else if (kind === 'reset') {
        if (!(await resetDefinition(controller, workspace.id))) return;
      } else {
        if (kind === 'save-as' && !definitionKeySchema.safeParse(key.trim()).success)
          throw new Error(
            tr(
              'Use a key with one to eight path segments containing letters, numbers, dots, underscores or hyphens. The segments "." and ".." are not allowed.',
            ),
          );
        const result = await saveDefinition(
          workspace.id,
          confirmingSave,
          kind === 'save-as' ? { key: key.trim(), name: name.trim() } : undefined,
        );
        if (result.kind === 'needs-confirmation') {
          setReply(result);
          return;
        }
        if (result.kind !== 'saved') throw new Error(tr('The definition could not be saved.'));
      }
      onClose();
    } catch (failure) {
      setReply(undefined);
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={title}
      onClose={() => {
        if (!busy) onClose();
      }}
      className="definition-dialog"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="dialog-copy">
          {!ready && <p role="status">{tr('Preparing…')}</p>}
          {ready && kind === 'close' && (workspace.definition || proposal || !error) && (
            <p>
              {tr('Close “{name}”?', { name: workspace.name })}{' '}
              {shells > 0 && (
                <>{countedText(shells, 'Its terminal stops.', 'Its {count} terminals stop.')} </>
              )}
              {proposal ? (
                <span>
                  {tr('Remember {count} planes for “{name}” ({root}) on this Mac.', {
                    count: proposal.count,
                    name: proposal.name,
                    root: proposal.root,
                  })}
                  {proposal.excluded.length > 0 && (
                    <>
                      <strong>
                        {' '}
                        {tr('The following planes close without being remembered.')}{' '}
                      </strong>
                      {proposal.excluded.join(', ')}.
                      {getState().saved.activeWorkspace !== workspace.id &&
                        !workspace.layout &&
                        tr(
                          ' Switch to this workspace before closing to keep the exact positions of the remaining planes.',
                        )}
                    </>
                  )}
                </span>
              ) : memoryProblem ? (
                tr(
                  'Viewer can’t remember its planes: {memoryProblem}. It opens from its definition next time.',
                  { memoryProblem },
                )
              ) : (
                tr('Viewer remembers its planes for next time.')
              )}
            </p>
          )}
          {kind === 'reset' && (
            <p>
              {tr('{planes}; {opening} open from the definition.', {
                planes: countedText(
                  workspace.panes.length,
                  '{count} plane closes',
                  '{count} planes close',
                ),
                opening: definition?.planes.length ?? 0,
              })}{' '}
              {shells > 0 && (
                <>
                  {countedText(
                    shells,
                    'Its running terminal stops.',
                    'Its {count} running terminals stop.',
                  )}{' '}
                </>
              )}
              {terminals > 0 && (
                <>
                  {countedText(
                    terminals,
                    '{count} terminal will ask before running its command.',
                    '{count} terminals will ask before running their command.',
                  )}
                </>
              )}
            </p>
          )}
          {kind === 'save' && reply?.kind === 'needs-confirmation' && (
            <p>
              {reply.curated && tr('This definition is curated. ')}
              {reply.changed &&
                tr(
                  'The definition changed since this workspace opened. Planes present only in the file are kept, including planes closed here. ',
                )}
              {reply.dropsCommands && tr('This save removes a command from the definition. ')}
              {tr('Save the current supported planes over the definition?')}
            </p>
          )}
          {kind === 'save-as' && (
            <div className="dialog-form">
              <FormField label={tr('Key')}>
                <input
                  data-autofocus
                  value={key}
                  maxLength={200}
                  required
                  onChange={(event) => setKey(event.target.value)}
                />
              </FormField>
              <FormField label={tr('Name')}>
                <input
                  value={name}
                  maxLength={100}
                  required
                  onChange={(event) => setName(event.target.value)}
                />
              </FormField>
              <p>
                {tr(
                  'The definition records supported planes, their order and layout. Unsaved text stays in Viewer.',
                )}
              </p>
            </div>
          )}
          {kind === 'reset' && ready && !definition && (
            <p className="muted">
              {tr('Its definition was removed, so there is nothing to reset to.')}
            </p>
          )}
          {error && (
            <p className="error" role="alert">
              {trMessage(error)}
            </p>
          )}
        </div>
        <footer>
          <button type="button" disabled={busy} onClick={onClose}>
            {tr('Cancel')}
          </button>
          <button
            type="submit"
            className={
              kind === 'save-as' || (kind === 'save' && !confirmingSave) ? 'primary' : 'danger'
            }
            disabled={
              !ready ||
              busy ||
              (kind === 'reset' && !definition) ||
              (kind === 'close' && !workspace.definition && !proposal && !!error)
            }
          >
            {kind === 'close'
              ? proposal
                ? tr('Remember and Close')
                : tr('Close Workspace')
              : kind === 'reset'
                ? tr('Reset to Definition')
                : kind === 'save-as'
                  ? tr('Save Definition')
                  : confirmingSave
                    ? tr('Save over Definition')
                    : tryAgainLabel}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
