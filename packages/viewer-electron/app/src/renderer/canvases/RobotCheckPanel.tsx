import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import type {
  ExperimentDocument as CanvasDocument,
  ExperimentAPI,
} from '@/domain/robotics/experiment-canvases';
import type { RobotCheckReport } from '@/domain/robotics/task';
import { errorText } from '@/renderer/ui/error-text';
import { Disclosure } from '@/renderer/ui/Disclosure';
import { RobotComparisonPanel } from './RobotComparisonPanel';

export function RobotCheckPanel({
  api,
  document,
  busy,
  group,
  onCheck,
  onSave,
  onSaveComparison,
  onDefinition,
}: {
  api: ExperimentAPI;
  document: CanvasDocument;
  busy: boolean;
  group?: string;
  onCheck(): void;
  onSave(): void;
  onSaveComparison(): void;
  onDefinition(sourceID: string, joint: string): void;
}) {
  const binding = document.robotCheck!;
  const key = JSON.stringify([document.id, document.revision, document.stateRevision, binding]);
  const [result, setResult] = useState<{
    key: string;
    report?: RobotCheckReport;
    error?: string;
  }>();
  useEffect(() => {
    let live = true;
    void api
      .canvas({ kind: 'robot-report', id: document.id })
      .then((reply) => {
        if (live) setResult({ key, report: reply.robotReport });
      })
      .catch((error: unknown) => {
        if (live) setResult({ key, error: errorText(error) });
      });
    return () => {
      live = false;
    };
  }, [api, key, document.id]);
  const current = result?.key === key ? result : undefined;
  const report = current?.report;
  const state = !current
    ? 'checking'
    : report?.status === 'checked'
      ? report.passed
        ? 'passed'
        : 'failed'
      : 'stale';
  const label = {
    checking: tr('Checking…'),
    passed: tr('Passed'),
    failed: tr('Needs review'),
    stale: tr('Check again'),
  }[state];
  const millimetres = (value: number) => (value * 1000).toFixed(3) + ' mm';
  return (
    <section className="canvas-robot-check" aria-label={tr('Robot check')} data-state={state}>
      <Disclosure
        variant="compact"
        className="canvas-inspector"
        group={group}
        closeOnEscape
        summary={tr('Robot check · {label}', { label })}
      >
        <div className="canvas-robot-report">
          <header>
            <strong>{tr('Checked by Viewer')}</strong>
            <button disabled={busy || state === 'checking'} onClick={onCheck}>
              {tr('Check poses')}
            </button>
            <button disabled={busy || report?.status !== 'checked'} onClick={onSave}>
              {tr('Save check JSON…')}
            </button>
          </header>
          {!current && <p role="status">{tr('Checking saved poses…')}</p>}
          {current?.error && <p role="alert">{trMessage(current.error)}</p>}
          {report?.status === 'stale' && <p>{trMessage(report.reason)}</p>}
          {report?.status === 'checked' && (
            <>
              <p>
                {report.passed
                  ? tr(
                      'Every target pose meets the {tolerance} position tolerance and hard joint limits.',
                      { tolerance: millimetres(report.input.tolerance) },
                    )
                  : tr(
                      'Some target poses do not meet the {tolerance} position tolerance and hard joint limits.',
                      { tolerance: millimetres(report.input.tolerance) },
                    )}
              </p>
              <table>
                <caption>
                  {tr('World-frame targets in meters; position error in millimeters')}
                </caption>
                <thead>
                  <tr>
                    <th>{tr('Target (X, Y, Z)')}</th>
                    <th>{tr('Position error')}</th>
                    <th>{tr('Result')}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.poses.map((pose) => (
                    <tr key={pose.targetID}>
                      <th scope="row">
                        {pose.targetID}
                        <small>
                          {report.input.targets
                            .find((t) => t.id === pose.targetID)!
                            .position.map((v) => v.toFixed(4))
                            .join(', ')}
                        </small>
                      </th>
                      <td>{millimetres(pose.residual)}</td>
                      <td>
                        {pose.withinTolerance && !pose.violations.length ? (
                          tr('Passed')
                        ) : (
                          <>
                            {!pose.withinTolerance && (
                              <span>{tr('Position outside tolerance')}</span>
                            )}
                            {pose.violations.map((v) => (
                              <button
                                key={v.joint}
                                onClick={() => onDefinition(binding.sourceID, v.joint)}
                              >
                                {tr('{joint}: {value} {unit}, limit {lower} to {upper}', {
                                  joint: v.joint,
                                  value: v.value.toFixed(3),
                                  unit: v.unit,
                                  lower: v.lower.toFixed(3),
                                  upper: v.upper.toFixed(3),
                                })}
                              </button>
                            ))}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p>
                {tr('Tool: {link} · offset {point} m. Base: {xyz} m; rotation {rpy} rad.', {
                  link: report.input.tool.link,
                  point: report.input.tool.point.join(', '),
                  xyz: report.input.base.xyz.join(', '),
                  rpy: report.input.base.rpy.join(', '),
                })}
              </p>
              <p className="canvas-robot-scope">
                {tr(
                  'Endpoint positions and hard joint limits only. Orientation, movement between poses, collision and physical operation are not checked.',
                )}
              </p>
            </>
          )}
        </div>
      </Disclosure>
      {document.fork && (
        <RobotComparisonPanel
          api={api}
          document={document}
          busy={busy}
          group={group}
          onSave={onSaveComparison}
        />
      )}
    </section>
  );
}
