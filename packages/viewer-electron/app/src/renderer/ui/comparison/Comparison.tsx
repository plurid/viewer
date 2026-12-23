import { tr, trMessage } from '@/domain/language/text';
import { useState } from 'react';
import type { ComparisonResult, ComparisonRow } from '@/domain/comparison/folders';
import type { ComparisonSide } from '@/domain/comparison/sources';
import type { DiffSource } from '@/domain/comparison/diff';
import type { FileEntry } from '@/domain/contracts';
import { copyIntents } from '@/domain/comparison/copy-choices';
import { useWorkspace } from '@/renderer/workspace/context';
import { Dialog, Loading } from '@/renderer/ui/primitives';
import { Disclosure } from '@/renderer/ui/Disclosure';
import { prepareOperationReview } from '@/renderer/ui/operations/OperationReview';
import { errorText } from '@/renderer/ui/error-text';
import { useWindowEvent } from '@/renderer/app/window-events';
import { plural } from '@/domain/plural';
import { pathFromInput, pathInputText } from '@/domain/files/path-label';
import { useHome } from '@/renderer/ui/PathLabel';
import { StaleResults } from './ComparisonFreshness';
import { ComparisonTable, rowsPerPage } from './ComparisonTable';
import { useFolderComparison, type FolderComparison } from './useFolderComparison';

/** One side of the comparison: its folder's name, its path to edit, and the folder chooser. */
function LocationField({
  side,
  value,
  disabled,
  onChange,
  onChoose,
}: {
  side: ComparisonSide;
  value: string;
  disabled: boolean;
  onChange(value: string): void;
  onChoose(): void;
}) {
  const home = useHome();
  const label = side === 'left' ? tr('Left location') : tr('Right location');
  return (
    <label>
      <span>
        {label} · {value.split('/').filter(Boolean).at(-1) || tr('Choose a location')}
      </span>
      <input
        aria-label={label}
        title={pathFromInput(value, home)}
        onBlur={(event) => {
          // a long path shows its end, where the folder's own name is
          event.currentTarget.scrollLeft = event.currentTarget.scrollWidth;
        }}
        disabled={disabled}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <button disabled={disabled} onClick={onChoose}>
        {tr('Choose Folder…')}
      </button>
    </label>
  );
}

/** How much was compared, how much is ticked, and which ticks to look at again. */
function ResultSummary({
  result,
  comparison,
}: {
  result: ComparisonResult;
  comparison: FolderComparison;
}) {
  const { chosen, outdated, dropped } = comparison;
  const toCheck = [...chosen].filter((path) => outdated.has(path)).length;
  return (
    <>
      <p className="muted">
        {plural(result.rows.length, 'item')} ·{' '}
        {result.coverage === 'complete' ? tr('All files compared') : tr('Some files not compared')}{' '}
        {tr('· {size} selected', { size: chosen.size })}
      </p>
      {toCheck > 0 && (
        <p role="status">
          {tr('{count} changed after you ticked them. Check them before you copy.', {
            count: plural(toCheck, 'item'),
          })}
        </p>
      )}
      {dropped > 0 && (
        <p role="status">
          {tr('{count} you ticked no longer need copying: gone from the left, or now the same.', {
            count: plural(dropped, 'item'),
          })}
        </p>
      )}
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
    </>
  );
}

const fileSource = (entry: FileEntry | undefined, absent: string): DiffSource =>
  entry?.kind === 'file' ? { kind: 'file', path: entry.path } : { kind: 'empty', name: absent };

export function ComparisonControls() {
  const workspace = useWorkspace();
  const home = useHome();
  const comparison = useFolderComparison();
  const { result, running, error, setError } = comparison;
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState('');
  const [right, setRight] = useState('');
  const [hashes, setHashes] = useState(false);
  const [page, setPage] = useState(0);
  useWindowEvent('viewer:compare', (files) => {
    setOpen(true);
    setError('');
    if (files.length) {
      comparison.clear();
      setLeft(pathInputText(files[0] ?? '', home));
      setRight(pathInputText(files[1] ?? '', home));
    }
  });
  if (!open) return null;

  const close = () => {
    comparison.cancel();
    comparison.stopWatching();
    setOpen(false);
  };
  const setLocation = (side: ComparisonSide, value: string) => {
    (side === 'left' ? setLeft : setRight)(value);
    comparison.clear();
  };
  const choose = async (side: ComparisonSide) => {
    const root = await window.viewer.chooseFolder();
    if (root) setLocation(side, pathInputText(root, home));
  };
  const compare = async () => {
    const compared = await comparison.compare({
      left: pathFromInput(left, home),
      right: pathFromInput(right, home),
      hashes,
    });
    if (compared) setPage(0);
  };
  const reviewCopy = async () => {
    if (!result) return;
    setError('');
    try {
      await prepareOperationReview(
        tr('Copy Selected Changes from Left to Right'),
        copyIntents(result, comparison.chosen),
      );
      comparison.stopWatching();
      setOpen(false);
    } catch (error) {
      setError(errorText(error));
    }
  };
  const openDiff = (row: ComparisonRow) => {
    workspace.openDiff(
      fileSource(row.left, tr('Absent on left')),
      fileSource(row.right, tr('Absent on right')),
    );
    close();
  };
  // a refresh can bring fewer rows than the page the person is on
  const lastPage = result ? Math.max(0, Math.ceil(result.rows.length / rowsPerPage) - 1) : 0;

  return (
    <Dialog wide title={tr('Compare Locations')} onClose={close}>
      <div className="dialog-body comparison-body">
        <div className="comparison-locations">
          {(['left', 'right'] as const).map((side) => (
            <LocationField
              key={side}
              side={side}
              value={side === 'left' ? left : right}
              disabled={!!running}
              onChange={(value) => setLocation(side, value)}
              onChoose={() => void choose(side).catch((error: Error) => setError(error.message))}
            />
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
            <StaleResults comparison={comparison} result={result} />
            <ResultSummary result={result} comparison={comparison} />
            <ComparisonTable
              result={result}
              page={Math.min(page, lastPage)}
              onPage={setPage}
              chosen={comparison.chosen}
              outdated={comparison.outdated}
              actions={{
                choose: comparison.choose,
                openDiff,
                openFile: (entry) => workspace.open(entry, undefined, { another: true }),
              }}
            />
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
          <button onClick={comparison.cancel}>{tr('Stop')}</button>
        ) : (
          <button onClick={close}>{tr('Close')}</button>
        )}
        <button disabled={!left || !right || !!running} onClick={() => void compare()}>
          {tr('Compare')}
        </button>
        <button
          className="primary"
          disabled={
            !result || !comparison.chosen.size || !!running || result.coverage !== 'complete'
          }
          onClick={() => void reviewCopy()}
        >
          {tr('Review Copy to Right…')}
        </button>
      </footer>
    </Dialog>
  );
}
