import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import type {
  ExperimentDocument as CanvasDocument,
  ExperimentAPI,
} from '@/domain/robotics/experiment-canvases';
import type { PlacementReport, PlacementComparison } from '@/domain/robotics/placement';
import { errorText } from '@/renderer/ui/error-text';
import { Disclosure } from '@/renderer/ui/Disclosure';

export function PlacementCheckPanel({
  api,
  document,
  group,
  busy,
  onCheck,
  onSave,
}: {
  api: ExperimentAPI;
  document: CanvasDocument;
  group?: string;
  busy: boolean;
  onCheck(): void;
  onSave(): void;
}) {
  const key = JSON.stringify([
    document.id,
    document.revision,
    document.stateRevision,
    document.placementCheck,
  ]);
  const forkID = document.fork?.id;
  const [result, setResult] = useState<{
    key: string;
    report?: PlacementReport;
    comparison?: PlacementComparison;
    error?: string;
  }>();
  useEffect(() => {
    let live = true;
    void Promise.all([
      api.canvas({ kind: 'placement-report', id: document.id }),
      forkID ? api.canvas({ kind: 'placement-comparison', id: document.id }) : undefined,
    ])
      .then(([report, comparison]) => {
        if (live)
          setResult({
            key,
            report: report.placementReport,
            comparison: comparison?.placementComparison,
          });
      })
      .catch((error: unknown) => {
        if (live) setResult({ key, error: errorText(error) });
      });
    return () => {
      live = false;
    };
  }, [api, document.id, forkID, key]);
  const current = result?.key === key ? result : undefined;
  const report = current?.report;
  const checked = report?.status === 'checked' ? report : undefined;
  const label = !current
    ? tr('Checking…')
    : !checked
      ? tr('Check again')
      : checked.recommended
        ? tr('Placements checked')
        : tr('No passing candidate');
  const comparison = current?.comparison;
  return (
    <Disclosure
      variant="compact"
      className="canvas-inspector"
      group={group}
      closeOnEscape
      summary={tr('Station study · {label}', { label })}
    >
      <div className="canvas-robot-report" data-placement-status={report?.status ?? 'loading'}>
        <header>
          <strong>{tr('Checked by Viewer')}</strong>
          <button disabled={busy} onClick={onCheck}>
            {tr('Check placements')}
          </button>
          <button disabled={busy || !checked} onClick={onSave}>
            {tr('Save check JSON…')}
          </button>
        </header>
        {current?.error && <p role="alert">{trMessage(current.error)}</p>}
        {report?.status === 'stale' && <p>{trMessage(report.reason)}</p>}
        {checked && (
          <>
            <table>
              <caption>
                {tr('Position tolerance {value} mm', {
                  value: (checked.brief.tolerance * 1000).toFixed(1),
                })}
              </caption>
              <thead>
                <tr>
                  <th>{tr('Mounting point')}</th>
                  <th>{tr('Passing targets')}</th>
                  <th>{tr('Mounting allowed')}</th>
                  <th>{tr('Maximum error')}</th>
                  <th>{tr('Move from existing')}</th>
                </tr>
              </thead>
              <tbody>
                {checked.candidates.map((c) => (
                  <tr key={c.id}>
                    <th scope="row">
                      {c.label}
                      {checked.input.selected === c.id ? tr(' · Selected') : ''}
                    </th>
                    <td>
                      {c.reached} / {c.total}
                    </td>
                    <td>{c.allowed ? tr('Yes') : tr('No')}</td>
                    <td>{tr('{value} mm', { value: (c.maximumError * 1000).toFixed(2) })}</td>
                    <td>{tr('{round} mm', { round: Math.round(c.distance * 1000) })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              {checked.recommended
                ? tr('Least movement among passing candidates: {label}.', {
                    label: checked.candidates.find((c) => c.id === checked.recommended)!.label,
                  })
                : tr('These candidate poses do not establish an allowed placement.')}
            </p>
            {comparison?.status === 'compared' && (
              <p>
                {tr(
                  'Compared with {title}: {before} → {after}. Same robot, targets and reserved areas.',
                  {
                    title: comparison.original.title,
                    before: comparison.original.report.input.selected ?? tr('no selection'),
                    after: comparison.alternative.report.input.selected ?? tr('no selection'),
                  },
                )}
              </p>
            )}
            {comparison?.status === 'unavailable' && <p>{trMessage(comparison.reason)}</p>}
            <p className="canvas-robot-scope">{checked.scope}</p>
          </>
        )}
      </div>
    </Disclosure>
  );
}
