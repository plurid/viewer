import { currentLanguage, tr, trMessage } from '@/domain/language/text';
import { useState } from 'react';
import type { WorkbookSheet, WorksheetPage } from '@/domain/previews/documents/office';

export function WorksheetNavigation({
  page,
  sheet,
  loading,
  previous,
  navigate,
}: {
  page: WorksheetPage;
  sheet: WorkbookSheet;
  loading: boolean;
  previous: number;
  navigate(row: number, direction: 'previous' | 'next' | 'jump'): void;
}) {
  const at = page.sheet + ':' + page.fromRow;
  const [draft, setDraft] = useState({ at, row: String(page.fromRow), error: '' });
  // A new page brings its own row in the same render. Reset in an effect, it landed after a row
  // the person had already typed, and replaced it.
  if (draft.at !== at) setDraft({ at, row: String(page.fromRow), error: '' });
  const { row, error } = draft.at === at ? draft : { row: String(page.fromRow), error: '' };
  const setRow = (value: string) => setDraft((current) => ({ ...current, row: value }));
  const setError = (value: string) => setDraft((current) => ({ ...current, error: value }));
  return (
    <>
      <nav className="worksheet-navigation" aria-label={tr('Worksheet rows')}>
        <button
          disabled={loading || page.fromRow <= 1}
          onClick={() => navigate(previous, 'previous')}
        >
          {tr('Previous')}
        </button>
        {/* one width for every range and for loading, so Next stays under the pointer */}
        <span className="muted readout worksheet-rows" role="status">
          {loading
            ? tr('Loading rows…')
            : sheet.rows.length
              ? tr('Rows {row}–{row2}', {
                  row: sheet.rows[0]!.row.toLocaleString(currentLanguage()),
                  row2: sheet.rows.at(-1)!.row.toLocaleString(currentLanguage()),
                })
              : tr('No rows from {fromRow}', {
                  fromRow: page.fromRow.toLocaleString(currentLanguage()),
                })}
        </span>
        <button
          disabled={loading || page.nextRow === undefined}
          onClick={() => navigate(page.nextRow!, 'next')}
        >
          {tr('Next')}
        </button>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const number = /^\d+$/.test(row) ? Number(row) : NaN;
            if (!Number.isSafeInteger(number) || number < 1 || number > 1048576) {
              setError(tr('Enter a row from 1 to 1,048,576.'));
              return;
            }
            setError('');
            navigate(number, 'jump');
          }}
        >
          <label>
            {tr('Row')}{' '}
            <input
              aria-label={tr('Go to source row')}
              inputMode="numeric"
              value={row}
              onChange={(event) => setRow(event.target.value)}
              aria-invalid={Boolean(error)}
              disabled={loading}
            />
          </label>
          <button type="submit" disabled={loading}>
            {tr('Go')}
          </button>
        </form>
      </nav>
      {error && (
        <p className="inline-warning" role="alert">
          {trMessage(error)}
        </p>
      )}
    </>
  );
}
