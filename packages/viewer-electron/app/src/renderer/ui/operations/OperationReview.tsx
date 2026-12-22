import { tr, trMessage } from '@/domain/language/text';
import { useRef, useState } from 'react';
import type { OperationIntent, OperationPlan } from '@/domain/operations/operation-plan';
import { OperationWait } from '@/renderer/operations/ConflictPrompt';
import { Dialog } from '@/renderer/ui/primitives';
import { reviewNameEditable, reviewProblem } from '@/domain/operations/operation-plan';
import { getState, report, setOperationsOpen } from '@/renderer/state/store';
import { useHome } from '@/renderer/ui/PathLabel';
import { homeText, pathInputText, pathFromInput } from '@/domain/files/path-label';
import { transformDescription } from '@/domain/operations/transforms';
import { sendWindowEvent, useWindowEvent } from '@/renderer/app/window-events';
import { plural } from '@/domain/plural';
import { operationLabel } from '@/renderer/ui/status-labels';
export function reviewOperationPlan(plan: OperationPlan) {
  sendWindowEvent('viewer:operation-plan', plan);
}
export async function prepareOperationReview(title: string, intents: OperationIntent[]) {
  const plan = await window.viewer.operationPlan({ kind: 'prepare', title, intents });
  if (!Array.isArray(plan)) reviewOperationPlan(plan);
}
function discard(plan: OperationPlan) {
  if (plan.status !== 'review') return;
  void window.viewer
    .operationPlan({ kind: 'cancel', id: plan.id, revision: plan.revision })
    .catch(report);
}

export function OperationReviewControls() {
  const home = useHome();
  const [plan, setPlan] = useState<OperationPlan>();
  const current = useRef<OperationPlan | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [checkpoint, setCheckpoint] = useState(false);
  const [page, setPage] = useState(0);
  useWindowEvent('viewer:operation-plan', (next) => {
    const previous = current.current;
    if (previous?.id === next.id && previous.revision >= next.revision) return;
    if (previous && previous.id !== next.id) discard(previous);
    current.current = next;
    setPlan({
      ...next,
      rows: next.rows.map((row) =>
        row.destination ? { ...row, destination: pathInputText(row.destination, home) } : row,
      ),
    });
    setBusy(false);
    setError('');
    setCheckpoint(false);
    setPage(0);
  });
  if (!plan) return null;
  const selected = plan.rows.filter((row) => row.approved),
    start = page * 100;
  const platform = getState()?.bootstrap.platform ?? 'darwin';
  const problem = (row: OperationPlan['rows'][number]) =>
    reviewProblem(
      row.destination ? { ...row, destination: pathFromInput(row.destination, home) } : row,
      platform,
    );
  const invalid = selected.find(problem);
  const pending = () =>
    current.current?.id === plan.id && current.current.revision === plan.revision;
  const close = () => {
    if (busy || !pending()) return;
    current.current = undefined;
    discard(plan);
    setPlan(undefined);
  };
  const edit = (id: string, value: Partial<OperationPlan['rows'][number]>) =>
    setPlan({
      ...plan,
      rows: plan.rows.map((row) => (row.id === id ? { ...row, ...value } : row)),
    });
  return (
    <Dialog
      key={plan.id}
      wide
      title={trMessage(plan.title)}
      onClose={close}
      className="operation-review-dialog"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!pending() || busy || invalid || !selected.length || plan.status !== 'review') return;
          setBusy(true);
          setError('');
          void window.viewer
            .operationPlan({
              kind: 'apply',
              id: plan.id,
              revision: plan.revision,
              checkpoint,
              rows: plan.rows.map(({ id, approved, destination, name }) =>
                approved
                  ? {
                      id,
                      approved,
                      destination: destination && pathFromInput(destination, home),
                      name,
                    }
                  : { id, approved },
              ),
            })
            .then(() => {
              if (pending()) {
                current.current = undefined;
                setPlan(undefined);
              }
              setOperationsOpen(true);
            })
            .catch((error: Error) => {
              if (pending()) {
                setBusy(false);
                setError(error.message);
              } else report(error);
            });
        }}
      >
        <div className="dialog-body operation-review-body">
          <p className="muted">
            {tr(
              '{count} of {count2} selected. Viewer checks each file and folder again before it starts.',
              { count: selected.length, count2: plural(plan.rows.length, 'change') },
            )}
          </p>
          <div className="settings-actions">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                setPlan({ ...plan, rows: plan.rows.map((row) => ({ ...row, approved: true })) })
              }
            >
              {tr('Select All')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                setPlan({ ...plan, rows: plan.rows.map((row) => ({ ...row, approved: false })) })
              }
            >
              {tr('Deselect All')}
            </button>
          </div>
          {plan.rows.slice(start, start + 100).map((row) => (
            <div className="operation-review-row" key={row.id}>
              <input
                aria-label={tr('Include ') + (row.source ?? row.name)}
                type="checkbox"
                disabled={busy}
                checked={row.approved}
                onChange={(event) => edit(row.id, { approved: event.target.checked })}
              />
              <div>
                <strong>
                  {operationLabel(row.kind)} “{row.source?.split('/').pop() ?? row.name}”
                </strong>
                <span className="muted" title={row.source}>
                  {homeText(row.source ?? '', home)}
                </span>
                {row.sources?.slice(1).map((source) => (
                  <span className="muted" key={source}>
                    {homeText(source, home)}
                  </span>
                ))}
                {row.transform && <p>{transformDescription(row.transform)}</p>}
                {reviewNameEditable(row) ? (
                  <label>
                    {tr('Name')}
                    <input
                      aria-label={tr('Destination name')}
                      disabled={busy}
                      value={row.name ?? ''}
                      onChange={(event) => edit(row.id, { name: event.target.value })}
                    />
                  </label>
                ) : null}
                {row.destination !== undefined && (
                  <label>
                    {tr('Destination folder')}
                    <input
                      aria-label={tr('Destination folder')}
                      disabled={busy}
                      title={pathFromInput(row.destination, home)}
                      value={row.destination}
                      onChange={(event) => edit(row.id, { destination: event.target.value })}
                    />
                  </label>
                )}
                {row.issue && <p className="error">{trMessage(row.issue)}</p>}
                {problem(row) && (
                  <p className="error" role="alert">
                    {problem(row)}
                  </p>
                )}
              </div>
            </div>
          ))}
          {plan.rows.length > 100 && (
            <div className="settings-actions">
              <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>
                {tr('Previous')}
              </button>
              <span>
                {start + 1}
                {tr('–{min} of {count}', {
                  min: Math.min(start + 100, plan.rows.length),
                  count: plan.rows.length,
                })}
              </span>
              <button
                type="button"
                disabled={start + 100 >= plan.rows.length}
                onClick={() => setPage(page + 1)}
              >
                {tr('Next')}
              </button>
            </div>
          )}
          <label className="review-checkpoint">
            <input
              type="checkbox"
              disabled={busy}
              checked={checkpoint}
              onChange={(event) => setCheckpoint(event.target.checked)}
            />
            <span>
              {tr('Keep a copy of the originals first')}
              <small>
                {tr('Keeps contents and permissions. A copy also keeps what it replaces.')}
              </small>
            </span>
          </label>
          {invalid && !plan.rows.slice(start, start + 100).includes(invalid) && (
            <button
              type="button"
              onClick={() => setPage(Math.floor(plan.rows.indexOf(invalid) / 100))}
            >
              {tr('Show the first change that needs attention')}
            </button>
          )}
          {error && (
            <p className="error" role="alert">
              {trMessage(error)}
            </p>
          )}
          {busy && <OperationWait label={tr('Checking and queuing changes…')} />}
        </div>
        <footer>
          <button type="button" data-autofocus disabled={busy} onClick={close}>
            {tr('Cancel')}
          </button>
          <button
            className="primary"
            type="submit"
            disabled={busy || !!invalid || !selected.length || plan.status !== 'review'}
          >
            {tr('Apply {count}', { count: plural(selected.length, 'Change') })}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
