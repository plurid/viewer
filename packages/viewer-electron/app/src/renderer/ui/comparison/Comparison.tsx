import { tr, trMessage } from '@/domain/language/text';
import { useState } from 'react';
import type { ComparisonResult, ComparisonRow } from '@/domain/comparison/folders';
import type { OperationIntent } from '@/domain/operations/operation-plan';
import { sourceVersion } from '@/domain/files/inspection';
import { formatBytes } from '@/domain/files/entries';
import { useWorkspace } from '@/renderer/workspace/context';
import { Dialog, Loading } from '@/renderer/ui/primitives';
import { Disclosure } from '@/renderer/ui/Disclosure';
import { prepareOperationReview } from '@/renderer/ui/operations/OperationReview';
import { errorText } from '@/renderer/ui/error-text';
import { useWindowEvent } from '@/renderer/app/window-events';
import { plural } from '@/domain/plural';
import { pathFromInput, pathInputText } from '@/domain/files/path-label';
import { useHome } from '@/renderer/ui/PathLabel';

const labels: Record<ComparisonRow['status'], string> = {
  'left-only': tr('Only on left'),
  'right-only': tr('Only on right'),
  different: tr('Different'),
  same: tr('Same contents'),
  'same-metadata': tr('Same size and date'),
  unknown: tr('Unknown'),
};
export function ComparisonControls() {
  const workspace = useWorkspace();
  const home = useHome();
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState('');
  const [right, setRight] = useState('');
  const [hashes, setHashes] = useState(false);
  const [result, setResult] = useState<ComparisonResult>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [running, setRunning] = useState('');
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  useWindowEvent('viewer:compare', (files) => {
    setOpen(true);
    setError('');
    if (files.length) {
      setLeft(pathInputText(files[0] ?? '', home));
      setRight(pathInputText(files[1] ?? '', home));
    }
  });
  if (!open) return null;
  const close = () => {
    if (running) void window.viewer.compare({ kind: 'cancel', id: running });
    setOpen(false);
  };
  const choose = async (side: 'left' | 'right') => {
    const root = await window.viewer.chooseFolder();
    if (root) {
      (side === 'left' ? setLeft : setRight)(pathInputText(root, home));
      setResult(undefined);
    }
  };
  const compare = async () => {
    const id = crypto.randomUUID();
    setRunning(id);
    setError('');
    try {
      const value = await window.viewer.compare({
        kind: 'run',
        id,
        left: pathFromInput(left, home),
        right: pathFromInput(right, home),
        hashes,
      });
      if (value) {
        setResult(value);
        setSelected(
          new Set(
            value.rows
              .filter((row) => row.left && row.status === 'left-only')
              .map((row) => row.path),
          ),
        );
        setPage(0);
      }
    } catch (error) {
      setError(errorText(error));
    } finally {
      setRunning('');
    }
  };
  const reconcile = async () => {
    if (!result) return;
    setError('');
    try {
      const chosen = result.rows.filter(
        (row) =>
          selected.has(row.path) && row.left && row.status !== 'unknown' && row.status !== 'same',
      );
      const roots = chosen.filter(
        (row) =>
          !chosen.some(
            (parent) =>
              parent !== row &&
              parent.left?.kind === 'directory' &&
              row.path.startsWith(parent.path + '/'),
          ),
      );
      if (
        roots.some((row) =>
          result.rows.some(
            (child) => child.path.startsWith(row.path + '/') && child.status === 'unknown',
          ),
        )
      )
        throw new Error(
          tr('A selected folder contains unknown files. Resolve them before copying the folder.'),
        );
      const intents: OperationIntent[] = roots.map((row) => ({
        kind: 'copy',
        sources: [row.left!.path],
        expectedSources: result.rows
          .filter((child) => child.left && (child === row || child.path.startsWith(row.path + '/')))
          .map((child) => ({ path: child.left!.path, version: sourceVersion(child.left!) })),
        ...(row.path === '.' ? { name: row.right!.name } : {}),
        destination:
          row.path === '.'
            ? result.right.substring(0, result.right.lastIndexOf('/'))
            : result.right + '/' + row.path.split('/').slice(0, -1).join('/'),
      }));
      await prepareOperationReview(tr('Copy Selected Changes from Left to Right'), intents);
      setOpen(false);
    } catch (error) {
      setError(errorText(error));
    }
  };
  const start = page * 100;
  return (
    <Dialog wide title={tr('Compare Locations')} onClose={close}>
      <div className="dialog-body comparison-body">
        <div className="comparison-locations">
          {(['left', 'right'] as const).map((side) => (
            <label key={side}>
              <span>
                {side === 'left' ? tr('Left location') : tr('Right location')} ·{' '}
                {(side === 'left' ? left : right).split('/').filter(Boolean).at(-1) ||
                  tr('Choose a location')}
              </span>
              <input
                aria-label={side === 'left' ? tr('Left location') : tr('Right location')}
                title={pathFromInput(side === 'left' ? left : right, home)}
                onBlur={(event) => {
                  event.currentTarget.scrollLeft = event.currentTarget.scrollWidth;
                }}
                disabled={!!running}
                value={side === 'left' ? left : right}
                onChange={(event) => {
                  (side === 'left' ? setLeft : setRight)(event.target.value);
                  setResult(undefined);
                }}
              />
              <button
                disabled={!!running}
                onClick={() => void choose(side).catch((error: Error) => setError(error.message))}
              >
                {tr('Choose Folder…')}
              </button>
            </label>
          ))}
        </div>
        <label className="review-checkpoint">
          <input
            type="checkbox"
            checked={hashes}
            disabled={!!running}
            onChange={(event) => setHashes(event.target.checked)}
          />
          <span>
            {tr('Read file contents to compare SHA-256')}
            <small>
              {tr(
                'May download files stored in iCloud or another provider. Without it, Viewer compares size and date only.',
              )}
            </small>
          </span>
        </label>
        {running && <Loading label={tr('Comparing locations…')} />}
        {result && (
          <>
            <p className="muted">
              {plural(result.rows.length, 'item')} ·{' '}
              {result.coverage === 'complete'
                ? tr('All files compared')
                : tr('Some files not compared')}{' '}
              {tr('· {size} selected', { size: selected.size })}
            </p>
            {result.errors.length > 0 && (
              <Disclosure
                variant="inline"
                summary={tr('{count} unreadable or changed', {
                  count: plural(result.errors.length, 'location'),
                })}
              >
                {result.errors.slice(0, 100).map((issue, index) => (
                  <p className="error" key={index}>
                    {issue.path}: {trMessage(issue.message)}
                  </p>
                ))}
              </Disclosure>
            )}
            <div
              className="comparison-table"
              role="table"
              aria-label={tr('Comparison results')}
              aria-rowcount={result.rows.length + 1}
            >
              <div className="comparison-row comparison-heading" role="row">
                <span role="columnheader" aria-label={tr('Select changes')} />
                <span role="columnheader">{tr('Relative path')}</span>
                <span role="columnheader">{tr('Left size')}</span>
                <span role="columnheader">{tr('Right size')}</span>
                <span role="columnheader">{tr('Status')}</span>
              </div>
              {result.rows.slice(start, start + 100).map((row) => (
                <div
                  className="comparison-row"
                  role="row"
                  key={row.path}
                  title={trMessage(row.reason)}
                >
                  <span role="cell">
                    <input
                      aria-label={tr('Copy {path} from left to right', { path: row.path })}
                      type="checkbox"
                      disabled={!row.left || row.status === 'unknown' || row.status === 'same'}
                      checked={selected.has(row.path)}
                      onChange={(event) => {
                        const next = new Set(selected);
                        if (event.target.checked) next.add(row.path);
                        else next.delete(row.path);
                        setSelected(next);
                      }}
                    />
                  </span>
                  <span className="comparison-name" role="cell">
                    {row.path}
                    <span className="settings-actions">
                      {(row.left?.kind === 'file' || row.right?.kind === 'file') && (
                        <button
                          onClick={() => {
                            workspace.openDiff(
                              row.left?.kind === 'file'
                                ? { kind: 'file', path: row.left.path }
                                : { kind: 'empty', name: tr('Absent on left') },
                              row.right?.kind === 'file'
                                ? { kind: 'file', path: row.right.path }
                                : { kind: 'empty', name: tr('Absent on right') },
                            );
                            close();
                          }}
                        >
                          {tr('Open Diff')}
                        </button>
                      )}
                      {row.left?.kind === 'file' && (
                        <button
                          onClick={() => workspace.open(row.left!, undefined, { another: true })}
                        >
                          {tr('Open Left')}
                        </button>
                      )}
                      {row.right?.kind === 'file' && (
                        <button
                          onClick={() => workspace.open(row.right!, undefined, { another: true })}
                        >
                          {tr('Open Right')}
                        </button>
                      )}
                    </span>
                  </span>
                  <span role="cell">
                    {row.left?.kind === 'file'
                      ? formatBytes(row.left.size)
                      : row.left
                        ? tr('Folder')
                        : ''}
                  </span>
                  <span role="cell">
                    {row.right?.kind === 'file'
                      ? formatBytes(row.right.size)
                      : row.right
                        ? tr('Folder')
                        : ''}
                  </span>
                  <span role="cell">{labels[row.status]}</span>
                </div>
              ))}
            </div>
            {result.rows.length > 100 && (
              <div className="settings-actions">
                <button disabled={!page} onClick={() => setPage(page - 1)}>
                  {tr('Previous')}
                </button>
                <span>
                  {start + 1}
                  {tr('–{min} of {count}', {
                    min: Math.min(start + 100, result.rows.length),
                    count: result.rows.length,
                  })}
                </span>
                <button
                  disabled={start + 100 >= result.rows.length}
                  onClick={() => setPage(page + 1)}
                >
                  {tr('Next')}
                </button>
              </div>
            )}
          </>
        )}
        {error && (
          <p className="error" role="alert">
            {trMessage(error)}
          </p>
        )}
      </div>
      <footer>
        {running ? (
          <button onClick={() => void window.viewer.compare({ kind: 'cancel', id: running })}>
            {tr('Stop')}
          </button>
        ) : (
          <button onClick={close}>{tr('Close')}</button>
        )}
        <button disabled={!left || !right || !!running} onClick={() => void compare()}>
          {tr('Compare')}
        </button>
        <button
          className="primary"
          disabled={!result || !selected.size || !!running || result.coverage !== 'complete'}
          onClick={() => void reconcile()}
        >
          {tr('Review Copy to Right…')}
        </button>
      </footer>
    </Dialog>
  );
}
