import { tr } from '@/domain/language/text';
import { useState } from 'react';
import type { OperationJob } from '@/domain/contracts';
import type { OptimizationOptions } from '@/domain/operations/optimization';
import { formatOptimizationSize } from '@/domain/operations/optimization';
import { homeText } from '@/domain/files/path-label';
import { baseName } from '@/domain/workspaces/planes';
import { FileName } from '@/renderer/ui/FileName';
import { useHome } from '@/renderer/ui/PathLabel';
import { tryAgainLabel } from '@/renderer/ui/primitives';
import { outcomeOf, savesSpace } from './optimization-outcome';
import type { Outcome } from './optimization-outcome';
import type { OptimizationRow, OptimizationSession } from './useOptimizationSession';

const pageSize = 50;

interface ResultsProps {
  session: OptimizationSession;
  jobs: OperationJob[];
  /** The options as they apply; none while one of them is out of range. */
  options?: OptimizationOptions;
  /** A copy is being saved. */
  saving: boolean;
  onOpen(file: string): void;
}

/** What can be done with a file's outcome: look at both, make it again, or open what was saved. */
function OutcomeActions({
  row,
  outcome,
  session,
  options,
  saving,
  onOpen,
}: Omit<ResultsProps, 'jobs'> & { row: OptimizationRow; outcome: Outcome }) {
  const { candidate, file } = row;
  const { saved } = outcome;
  return (
    <span className="optimize-actions">
      {candidate && outcome.kind === 'smaller' && (
        <button
          type="button"
          disabled={saving || !!session.reviewing}
          onClick={() => void session.review(candidate)}
        >
          {tr('Compare')}
        </button>
      )}
      {['failed', 'stopped'].includes(outcome.kind) && (
        <button
          type="button"
          disabled={saving || session.preparing || !options}
          onClick={() => void session.prepare(options!, [file.path])}
        >
          {tryAgainLabel}
        </button>
      )}
      {saved && (
        <button type="button" onClick={() => onOpen(saved)}>
          {tr('Open')}
        </button>
      )}
    </span>
  );
}

const limitClass = (limit: NonNullable<Outcome['limit']>) =>
  limit.met ? 'optimize-limit-met' : 'optimize-limit-missed';

/** One file's outcome: its size now and after, on a line of its own under the options. */
export function OneOptimizationResult(props: ResultsProps) {
  const home = useHome();
  const row = props.session.rows[0]!;
  const outcome = outcomeOf(row, props.jobs);
  const { candidate, file } = row;
  const { kind, text, limit, saved } = outcome;
  const before = formatOptimizationSize(candidate?.inputBytes ?? file.size);
  const after =
    kind === 'smaller' && candidate
      ? formatOptimizationSize(candidate.outputBytes, candidate.targetSize?.bytes)
      : undefined;
  return (
    <div className="optimize-result" role="status" aria-label={tr('Result')} data-outcome={kind}>
      <div className="optimize-result-text">
        <strong className="optimize-sizes">
          {before}
          {after && (
            <>
              {' '}
              <span aria-label={tr('becomes')}>→</span> {after}
            </>
          )}
        </strong>
        <span className={kind === 'failed' ? 'error' : `optimize-outcome is-${kind}`}>
          {kind === 'working' && <span className="spinner" />}
          {saved ? tr('Saved as {baseName}', { baseName: baseName(saved) }) : homeText(text, home)}
          {limit && <span className={limitClass(limit)}> · {limit.text}</span>}
        </span>
      </div>
      <OutcomeActions {...props} row={row} outcome={outcome} />
    </div>
  );
}

/** Several files' outcomes, a page of rows at a time, so a thousand files keep few rows alive. */
export function OptimizationResults({
  sourceRoot,
  ...props
}: ResultsProps & {
  /** The folder the names are relative to, when the copies keep its folders. */
  sourceRoot?: string;
}) {
  const { session, jobs, saving } = props;
  const [page, setPage] = useState(0);
  const home = useHome();
  const total = session.rows.length;
  const first = page * pageSize;
  return (
    <>
      <div className="optimize-results">
        <table>
          <thead>
            <tr>
              <th scope="col">
                <span className="visually-hidden">{tr('Save')}</span>
              </th>
              <th scope="col">{tr('File name')}</th>
              <th scope="col" className="optimize-size">
                {tr('Now')}
              </th>
              <th scope="col" className="optimize-size">
                {tr('After')}
              </th>
              <th scope="col">{tr('Result')}</th>
              <th scope="col">
                <span className="visually-hidden">{tr('Actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {session.rows.slice(first, first + pageSize).map((row) => {
              const { candidate, file } = row;
              const outcome = outcomeOf(row, jobs);
              const name = sourceRoot ? file.path.slice(sourceRoot.length + 1) : file.name;
              return (
                <tr key={file.path} data-optimization-file={file.name} data-outcome={outcome.kind}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={tr('Save {name}', { name: file.name })}
                      checked={row.selected}
                      disabled={saving || !savesSpace(candidate) || row.exported}
                      onChange={(event) => session.select(file.path, event.target.checked)}
                    />
                  </td>
                  <td>
                    <FileName name={name} />
                  </td>
                  <td className="optimize-size">
                    {formatOptimizationSize(candidate?.inputBytes ?? file.size)}
                  </td>
                  <td className="optimize-size">
                    {candidate && savesSpace(candidate)
                      ? formatOptimizationSize(candidate.outputBytes, candidate.targetSize?.bytes)
                      : ''}
                  </td>
                  <td>
                    <span
                      title={outcome.kind === 'failed' ? homeText(outcome.text, home) : undefined}
                      className={
                        outcome.kind === 'failed' ? 'error' : `optimize-outcome is-${outcome.kind}`
                      }
                    >
                      {homeText(outcome.text, home)}
                    </span>
                    {outcome.limit && (
                      <small className={limitClass(outcome.limit)}>{outcome.limit.text}</small>
                    )}
                  </td>
                  <td>
                    <OutcomeActions {...props} row={row} outcome={outcome} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {total > pageSize && (
        <div className="optimize-pages">
          <button disabled={page === 0} onClick={() => setPage(page - 1)}>
            {tr('Previous Files')}
          </button>
          <span>
            {first + 1}
            {tr('–{min} of {total}', { min: Math.min(total, first + pageSize), total })}
          </span>
          <button disabled={first + pageSize >= total} onClick={() => setPage(page + 1)}>
            {tr('Next Files')}
          </button>
        </div>
      )}
    </>
  );
}
