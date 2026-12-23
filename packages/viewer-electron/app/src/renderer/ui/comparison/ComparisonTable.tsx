import { tr, trMessage } from '@/domain/language/text';
import type { ComparisonResult, ComparisonRow } from '@/domain/comparison/folders';
import { canCopy } from '@/domain/comparison/copy-choices';
import type { FileEntry } from '@/domain/contracts';
import { formatBytes } from '@/domain/files/entries';

export const rowsPerPage = 100;

const statusLabels: Record<ComparisonRow['status'], string> = {
  'left-only': tr('Only on left'),
  'right-only': tr('Only on right'),
  different: tr('Different'),
  same: tr('Same contents'),
  'same-metadata': tr('Same size and date'),
  unknown: tr('Unknown'),
};

function sizeText(entry: FileEntry | undefined): string {
  if (!entry) return '';
  return entry.kind === 'file' ? formatBytes(entry.size) : tr('Folder');
}

export interface RowActions {
  choose(path: string, ticked: boolean): void;
  openDiff(row: ComparisonRow): void;
  openFile(entry: FileEntry): void;
}

function ComparisonRowView({
  row,
  ticked,
  outdated,
  actions,
}: {
  row: ComparisonRow;
  ticked: boolean;
  outdated: boolean;
  actions: RowActions;
}) {
  const leftFile = row.left?.kind === 'file' ? row.left : undefined;
  const rightFile = row.right?.kind === 'file' ? row.right : undefined;
  return (
    <div className="comparison-row" role="row" title={trMessage(row.reason)}>
      <span role="cell">
        <input
          aria-label={tr('Copy {path} from left to right', { path: row.path })}
          type="checkbox"
          disabled={!canCopy(row)}
          checked={ticked}
          onChange={(event) => actions.choose(row.path, event.target.checked)}
        />
      </span>
      <span className="comparison-name" role="cell">
        {row.path}
        <span className="settings-actions">
          {(leftFile || rightFile) && (
            <button onClick={() => actions.openDiff(row)}>{tr('Open Diff')}</button>
          )}
          {leftFile && (
            <button onClick={() => actions.openFile(leftFile)}>{tr('Open Left')}</button>
          )}
          {rightFile && (
            <button onClick={() => actions.openFile(rightFile)}>{tr('Open Right')}</button>
          )}
        </span>
      </span>
      <span role="cell">{sizeText(row.left)}</span>
      <span role="cell">{sizeText(row.right)}</span>
      <span role="cell">
        {statusLabels[row.status]}
        {outdated && <small className="muted"> · {tr('Changed since you looked')}</small>}
      </span>
    </div>
  );
}

/** One page of a comparison's rows, with a tick for each item that can be copied. */
export function ComparisonTable({
  result,
  page,
  onPage,
  chosen,
  outdated,
  actions,
}: {
  result: ComparisonResult;
  page: number;
  onPage(page: number): void;
  chosen: ReadonlySet<string>;
  outdated: ReadonlySet<string>;
  actions: RowActions;
}) {
  const start = page * rowsPerPage;
  const end = Math.min(start + rowsPerPage, result.rows.length);
  return (
    <>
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
        {result.rows.slice(start, end).map((row) => (
          <ComparisonRowView
            key={row.path}
            row={row}
            ticked={chosen.has(row.path)}
            outdated={outdated.has(row.path)}
            actions={actions}
          />
        ))}
      </div>
      {result.rows.length > rowsPerPage && (
        <div className="settings-actions">
          <button disabled={!page} onClick={() => onPage(page - 1)}>
            {tr('Previous')}
          </button>
          <span>
            {start + 1}
            {tr('–{min} of {count}', { min: end, count: result.rows.length })}
          </span>
          <button disabled={end >= result.rows.length} onClick={() => onPage(page + 1)}>
            {tr('Next')}
          </button>
        </div>
      )}
    </>
  );
}
