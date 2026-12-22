import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import type {
  ExperimentDocument as CanvasDocument,
  ExperimentAPI,
} from '@/domain/robotics/experiment-canvases';
import type { RobotComparisonReport, RobotComparisonSide } from '@/domain/robotics/task';
import { errorText } from '@/renderer/ui/error-text';
import { Disclosure } from '@/renderer/ui/Disclosure';

const millimetres = (value: number) => (value * 1000).toFixed(3) + ' mm';
function measured(side: RobotComparisonSide, targetID: string) {
  const pose = side.report.poses.find((pose) => pose.targetID === targetID)!;
  return `${millimetres(pose.residual)} · ${pose.withinTolerance && !pose.violations.length ? tr('Passed') : tr('Needs review')}`;
}

export function RobotComparisonPanel({
  api,
  document,
  busy,
  group,
  onSave,
}: {
  api: ExperimentAPI;
  document: CanvasDocument;
  busy: boolean;
  group?: string;
  onSave(): void;
}) {
  const originalID = document.fork!.id;
  const [originalVersion, setOriginalVersion] = useState('');
  const key = JSON.stringify([
    document.id,
    document.revision,
    document.stateRevision,
    document.robotCheck,
    originalVersion,
  ]);
  const [result, setResult] = useState<{
    key: string;
    report?: RobotComparisonReport;
    error?: string;
  }>();
  useEffect(
    () =>
      window.viewer.onEvent((event) => {
        if (event.type === 'canvas' && event.document.id === originalID)
          setOriginalVersion(
            JSON.stringify([
              event.document.revision,
              event.document.stateRevision,
              event.document.stateRevision,
            ]),
          );
      }),
    [originalID],
  );
  useEffect(() => {
    let live = true;
    void api
      .canvas({ kind: 'robot-comparison', id: document.id })
      .then((reply) => {
        if (live) setResult({ key, report: reply.robotComparison });
      })
      .catch((error: unknown) => {
        if (live) setResult({ key, error: errorText(error) });
      });
    return () => {
      live = false;
    };
  }, [api, document.id, key]);
  const current = result?.key === key ? result : undefined;
  const report = current?.report;
  return (
    <section
      aria-label={tr('Base placement comparison')}
      className="canvas-robot-comparison"
      data-state={report?.status ?? 'checking'}
    >
      <Disclosure
        variant="compact"
        className="canvas-inspector"
        group={group}
        closeOnEscape
        summary={tr('Compare base placements')}
      >
        <div className="canvas-robot-report">
          <header>
            <strong>{tr('Base placements')}</strong>
            <button disabled={busy || report?.status !== 'compared'} onClick={onSave}>
              {tr('Save comparison JSON…')}
            </button>
          </header>
          {!current && <p role="status">{tr('Comparing saved poses…')}</p>}
          {current?.error && <p role="alert">{trMessage(current.error)}</p>}
          {report?.status === 'unavailable' && <p>{trMessage(report.reason)}</p>}
          {report?.status === 'compared' && (
            <>
              <p>
                {tr(
                  'Same model, fixed world targets, tool point and tolerance. A miss does not prove unreachability.',
                )}
              </p>
              <table>
                <caption>
                  {tr(
                    'Endpoint error and joint limits only. Replay and movement between poses are unchecked.',
                  )}
                </caption>
                <thead>
                  <tr>
                    <th>{tr('Target')}</th>
                    {(
                      [
                        [tr('Original'), report.original],
                        [tr('This alternative'), report.alternative],
                      ] as const
                    ).map(([label, side]) => (
                      <th key={side.id}>
                        {label}
                        <small>
                          {tr('Base {xyz} m', { xyz: side.report.input.base.xyz.join(', ') })}
                        </small>
                        {side.report.input.base.rpy.some((value) => value !== 0) && (
                          <small>
                            {tr('Rotation {rpy} rad', {
                              rpy: side.report.input.base.rpy.join(', '),
                            })}
                          </small>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.original.report.input.targets.map((target) => (
                    <tr key={target.id}>
                      <th scope="row">{target.id}</th>
                      <td>{measured(report.original, target.id)}</td>
                      <td>{measured(report.alternative, target.id)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
      </Disclosure>
    </section>
  );
}
