import { currentLanguage, tr, trMessage } from '@/domain/language/text';
import { lazy, Suspense, useCallback, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { WorkbookRow } from '@/domain/previews/documents/office';
import type {
  SQLiteObject,
  SQLiteObjectKind,
  SQLiteRequest,
  SQLiteRowCount,
  SQLiteRows,
  SQLiteTables,
  SQLiteUncounted,
  SQLiteUnreadable,
} from '@/domain/previews/data/sqlite';
import { sqliteCellText, sqliteLimits } from '@/domain/previews/data/sqlite';
import type { PreviewContext } from '@/renderer/previews/contracts';
import {
  PreviewToolbar,
  standaloneToolbar,
  usePreviewCommands,
} from '@/renderer/previews/controls';
import { headerItem } from '@/renderer/workspace/header-overflow';
import { DataTable } from '@/renderer/previews/DataTable';
import type { TableControls } from '@/renderer/previews/DataTable';
import { usePreviewState } from '@/renderer/previews/state';
import { useSQLite } from '@/renderer/previews/useSQLite';
import { Empty, Failure, Loading } from '@/renderer/ui/primitives';
import { PreviewFailure } from '@/renderer/previews/PreviewFailure';
import { plural } from '@/domain/plural';
import { Disclosure } from '@/renderer/ui/Disclosure';
import './sqlite.css';

// A `.db` file need not be SQLite: one that is not keeps the ordinary file preview.
const FilePreview = lazy(() => import('./TextPreview'));

type SQLiteView = 'rows' | 'schema';

const tablesRequest: SQLiteRequest = { kind: 'tables' };
// a saved query, not the View menu
const databaseView = tr('View{query}', { query: '' });
const kindLabels: Record<SQLiteObjectKind, string> = {
  table: tr('Table'),
  virtual: tr('Virtual table'),
  view: databaseView,
};
const uncountedLabels: Record<SQLiteUncounted, string> = {
  view: databaseView,
  time: tr('Not counted'),
  unreadable: tr('Unreadable'),
};
const schemaHeaders = [
  tr('Column'),
  tr('Type'),
  tr('Not null'),
  tr('Primary key'),
  tr('Default'),
  tr('Generated'),
];
const viewNotRun = [
  tr('A view runs a query stored in the database.'),
  tr('Viewer shows its columns and definition instead.'),
].join(' ');

export default function SQLitePreview(context: PreviewContext) {
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  const listing = useSQLite(context, tablesRequest, attempt);
  const reply = listing.reply;
  if (listing.error)
    return (
      <Unavailable
        context={context}
        title={tr("Can't read this database")}
        detail={listing.error}
        retry={reload}
      />
    );
  if (listing.loading || !reply) return <Loading label={tr('Reading database…')} />;
  if (reply.kind === 'unreadable') {
    if (reply.reason === 'not-sqlite' && context.resource.entry.extension === 'db')
      return (
        <Suspense fallback={<Loading />}>
          <FilePreview {...context} editing={undefined} />
        </Suspense>
      );
    return (
      <Unavailable
        context={context}
        title={unreadableTitle(reply)}
        detail={reply.message}
        retry={reload}
      />
    );
  }
  if (reply.kind !== 'tables')
    return (
      <Unavailable
        context={context}
        title={tr("Can't read this database")}
        detail={tr("Viewer couldn't read this database's tables.")}
        retry={reload}
      />
    );
  return <SQLiteDatabase context={context} database={reply} reload={reload} />;
}

function unreadableTitle(reply: SQLiteUnreadable): string {
  switch (reply.reason) {
    case 'not-sqlite':
      return tr('Not a readable SQLite database');
    case 'too-large':
      return tr('Database too large to show');
    case 'damaged':
      return "Can't read this database";
  }
}

function Unavailable({
  context,
  title,
  detail,
  retry,
}: {
  context: PreviewContext;
  title: string;
  detail: string;
  retry(): void;
}) {
  return (
    <PreviewFailure context={context} icon="data" title={title} detail={detail} onRetry={retry} />
  );
}

function readable(object: SQLiteObject): boolean {
  return object.kind !== 'view' && !object.problem;
}

function SQLiteDatabase({
  context,
  database,
  reload,
}: {
  context: PreviewContext;
  database: SQLiteTables;
  reload(): void;
}) {
  const [chosen, setChosen] = usePreviewState(context, 'sqlite.table', '');
  const [savedView, setView] = usePreviewState<SQLiteView>(context, 'sqlite.view', 'rows');
  const [savedOffset, setOffset] = usePreviewState(context, 'sqlite.offset', 0);
  const objects = database.objects;
  const remembered = objects.find((object) => object.name === chosen);
  const selected = remembered ?? objects.find(readable) ?? objects[0];
  const view: SQLiteView = savedView === 'schema' ? 'schema' : 'rows';
  // A remembered page belongs to the remembered table only.
  const offset =
    remembered &&
    Number.isSafeInteger(savedOffset) &&
    savedOffset >= 0 &&
    savedOffset <= sqliteLimits.offset
      ? savedOffset
      : 0;
  const choose = useCallback(
    (name: string) => {
      setChosen(name);
      setOffset(0);
    },
    [setChosen, setOffset],
  );
  // Paging the table shown by default remembers it too, so the page applies to it.
  const turnPage = useCallback(
    (next: number) => {
      if (selected) setChosen(selected.name);
      setOffset(next);
    },
    [selected, setChosen, setOffset],
  );
  usePreviewCommands(
    context,
    useMemo(
      () => [
        {
          id: 'sqlite-preview-view',
          label: view === 'schema' ? tr('Show Table Rows') : tr('Show Table Schema'),
          aliases: ['database', 'sqlite', 'columns'],
          available: Boolean(selected),
          run: () => setView(view === 'schema' ? 'rows' : 'schema'),
        },
      ],
      [view, selected, setView],
    ),
  );
  return (
    <div className="sqlite-viewer">
      <PreviewToolbar context={context}>
        <button aria-pressed={view === 'rows'} onClick={() => setView('rows')}>
          {tr('Rows')}
        </button>
        <button aria-pressed={view === 'schema'} onClick={() => setView('schema')}>
          {tr('Schema')}
        </button>
        <span className="toolbar-spacer" />
        <span className="muted">{objectsLabel(database)}</span>
      </PreviewToolbar>
      {database.wal && <p className="inline-warning">{tr('Recent changes may not appear yet.')}</p>}
      {database.limited && (
        <p className="inline-warning">
          {tr('Showing the first {objects} tables and views.', {
            objects: sqliteLimits.objects.toLocaleString(currentLanguage()),
          })}
        </p>
      )}
      {selected ? (
        <div className="sqlite-layout">
          <ObjectList objects={objects} selected={selected.name} choose={choose} />
          <section className="sqlite-content" aria-label={selected.name}>
            {view === 'schema' ? (
              <SchemaView key={selected.name} context={context} object={selected} />
            ) : readable(selected) ? (
              <RowsView
                key={selected.name}
                context={context}
                object={selected}
                offset={offset}
                setOffset={turnPage}
                version={database.version}
                reload={reload}
              />
            ) : (
              <Empty
                icon="data"
                title={
                  selected.kind === 'view' ? tr('Views are not run') : tr("Can't read these rows")
                }
                detail={selected.problem ?? viewNotRun}
              >
                <button onClick={() => setView('schema')}>{tr('Show Schema')}</button>
              </Empty>
            )}
          </section>
        </div>
      ) : (
        <Empty
          icon="data"
          title={tr('No tables')}
          detail={tr('This database has no tables or views.')}
        />
      )}
    </div>
  );
}

function objectsLabel(database: SQLiteTables): string {
  const tables = database.objects.filter((object) => object.kind !== 'view').length;
  const views = database.objects.length - tables;
  const parts = [plural(tables, 'table', 'tables')];
  if (views) parts.push(plural(views, 'view', 'views'));
  return parts.join(' · ');
}

function countLabel(count: SQLiteRowCount): string {
  switch (count.kind) {
    case 'exact':
      return plural(count.rows, 'row', 'rows');
    case 'at-least':
      return count.estimate
        ? `about ${plural(count.estimate, 'row', 'rows')}`
        : `${count.rows.toLocaleString(currentLanguage())}+ rows`;
    case 'not-counted':
      return uncountedLabels[count.reason];
  }
}

function objectTitle(object: SQLiteObject): string {
  const lines = [object.name, kindLabels[object.kind]];
  if (object.problem) lines.push(object.problem);
  return lines.join('\n');
}

function ObjectList({
  objects,
  selected,
  choose,
}: {
  objects: readonly SQLiteObject[];
  selected: string;
  choose(name: string): void;
}) {
  return (
    <nav className="sqlite-objects" aria-label={tr('Tables and views')}>
      {objects.map((object) => (
        <button
          key={object.name}
          className="sqlite-object"
          aria-current={object.name === selected ? 'true' : undefined}
          title={objectTitle(object)}
          onClick={() => choose(object.name)}
        >
          <span>{object.name}</span>
          <span className="muted tabular">{countLabel(object.count)}</span>
        </button>
      ))}
    </nav>
  );
}

/** A table's own toolbar, under the database's: measured where it stands, its counts facts the
 * footer shows with the file's others. */
function rowControls(controls: TableControls): ReactNode {
  return (
    <PreviewToolbar context={standaloneToolbar}>
      <input
        type="search"
        aria-label={tr('Filter rows on this page')}
        placeholder={tr('Filter this page')}
        value={controls.query}
        onChange={(event) => controls.setQuery(event.target.value)}
      />
      <span className="toolbar-spacer" />
      <span {...headerItem('rows', 9, 'detail')}>
        {plural(controls.rows, 'row', 'rows')} · {plural(controls.columns, 'column', 'columns')}
      </span>
    </PreviewToolbar>
  );
}

function schemaControls(controls: TableControls): ReactNode {
  return (
    <PreviewToolbar context={standaloneToolbar}>
      <input
        type="search"
        aria-label={tr('Filter columns')}
        placeholder={tr('Filter columns')}
        value={controls.query}
        onChange={(event) => controls.setQuery(event.target.value)}
      />
      <span className="toolbar-spacer" />
      <span {...headerItem('columns', 9, 'detail')}>
        {plural(controls.rows, 'column', 'columns')}
      </span>
    </PreviewToolbar>
  );
}

/** Rows are numbered from 2, below the header row, as delimited tables number theirs. */
function tableRows(page: SQLiteRows): WorkbookRow[] {
  return page.rows.map((cells, index) => ({
    row: page.offset + index + 2,
    cells: cells.map((cell, column) => ({ column: column + 1, value: sqliteCellText(cell) })),
  }));
}

function rangeLabel(page: SQLiteRows, count: SQLiteRowCount): string {
  if (!page.rows.length)
    return page.offset
      ? tr('No rows after row {offset}', { offset: page.offset.toLocaleString(currentLanguage()) })
      : tr('No rows');
  const first = (page.offset + 1).toLocaleString(currentLanguage());
  const last = (page.offset + page.rows.length).toLocaleString(currentLanguage());
  return tr('Rows {first}–{last}{totalLabel}', { first, last, totalLabel: totalLabel(count) });
}

function totalLabel(count: SQLiteRowCount): string {
  switch (count.kind) {
    case 'exact':
      return tr(' of {total}', { total: count.rows.toLocaleString(currentLanguage()) });
    case 'at-least':
      return count.estimate
        ? tr(' of about {estimate}', { estimate: count.estimate.toLocaleString(currentLanguage()) })
        : tr(' of {total}', { total: count.rows.toLocaleString(currentLanguage()) + '+' });
    case 'not-counted':
      return '';
  }
}

function RowsView({
  context,
  object,
  offset,
  setOffset,
  version,
  reload,
}: {
  context: PreviewContext;
  object: SQLiteObject;
  offset: number;
  setOffset(offset: number): void;
  version: string;
  reload(): void;
}) {
  const [attempt, setAttempt] = useState(0);
  // Pages can end early to stay within their text budget, so Previous returns to where it was.
  const [history, setHistory] = useState<number[]>([]);
  const request = useMemo<SQLiteRequest>(
    () => ({ kind: 'rows', table: object.name, offset, limit: sqliteLimits.pageRows }),
    [object.name, offset],
  );
  const load = useSQLite(context, request, attempt);
  const page = load.reply?.kind === 'rows' ? load.reply : undefined;
  const rows = useMemo(() => (page ? tableRows(page) : []), [page]);
  const retry = () => setAttempt((value) => value + 1);
  if (load.error)
    return (
      <Failure
        icon="data"
        title={tr("Can't read these rows")}
        detail={load.error}
        onRetry={retry}
      />
    );
  if (load.loading || !load.reply) return <Loading label={tr('Reading rows…')} />;
  if (load.reply.kind === 'unreadable')
    return (
      <Failure
        icon="data"
        title={unreadableTitle(load.reply)}
        detail={load.reply.message}
        onRetry={reload}
      />
    );
  if (!page)
    return (
      <Failure
        icon="data"
        title={tr("Can't read these rows")}
        detail={tr("Viewer couldn't read this table.")}
        onRetry={retry}
      />
    );
  const next = page.offset + page.rows.length;
  const beyond = page.more && next > sqliteLimits.offset;
  return (
    <>
      {page.version !== version && (
        <p className="inline-warning">
          {tr('The database changed since its tables were listed.')}{' '}
          <button onClick={reload}>{tr('Reload')}</button>
        </p>
      )}
      {page.columnCount > page.columns.length && (
        <p className="inline-warning">
          {tr('Showing the first {count} of {columnCount} columns.', {
            count: page.columns.length.toLocaleString(currentLanguage()),
            columnCount: page.columnCount.toLocaleString(currentLanguage()),
          })}
        </p>
      )}
      <DataTable
        key={page.offset}
        state={context.state}
        label={object.name}
        rows={rows}
        headers={page.columns}
        paged
        renderControls={rowControls}
      />
      <nav className="worksheet-navigation" aria-label={tr('Table rows')}>
        <button
          disabled={page.offset === 0}
          onClick={() => {
            setOffset(history.at(-1) ?? Math.max(0, page.offset - sqliteLimits.pageRows));
            setHistory((previous) => previous.slice(0, -1));
          }}
        >
          {tr('Previous')}
        </button>
        <span className="muted tabular" role="status">
          {rangeLabel(page, object.count)}
        </span>
        <button
          disabled={!page.more || beyond}
          onClick={() => {
            setHistory((previous) => [...previous, page.offset].slice(-128));
            setOffset(next);
          }}
        >
          {tr('Next')}
        </button>
        {beyond && (
          <span className="muted">
            {tr("Rows after {offset} aren't shown.", {
              offset: sqliteLimits.offset.toLocaleString(currentLanguage()),
            })}
          </span>
        )}
      </nav>
    </>
  );
}

function schemaRows(object: SQLiteObject): WorkbookRow[] {
  return object.columns.map((column, index) => {
    const values = [
      column.name,
      column.type,
      column.notNull ? tr('Yes') : '',
      column.primaryKey ? String(column.primaryKey) : '',
      column.defaultValue ?? '',
      column.generated === 'virtual' ? tr('Virtual, not computed') : (column.generated ?? ''),
    ];
    return {
      row: index + 2,
      cells: values.map((value, position) => ({ column: position + 1, value })),
    };
  });
}

function SchemaView({ context, object }: { context: PreviewContext; object: SQLiteObject }) {
  const rows = useMemo(() => schemaRows(object), [object]);
  return (
    <>
      {object.problem && <p className="inline-warning">{trMessage(object.problem)}</p>}
      {object.columnCount > object.columns.length && (
        <p className="inline-warning">
          {tr('Showing the first {count} of {columnCount} columns.', {
            count: object.columns.length.toLocaleString(currentLanguage()),
            columnCount: object.columnCount.toLocaleString(currentLanguage()),
          })}
        </p>
      )}
      {rows.length ? (
        <DataTable
          state={context.state}
          label={tr('{name} schema', { name: object.name })}
          rows={rows}
          headers={schemaHeaders}
          renderControls={schemaControls}
        />
      ) : (
        <p className="sqlite-note muted">{tr("Viewer couldn't read any columns.")}</p>
      )}
      {object.definition && (
        <Disclosure variant="compact" className="sqlite-definition" summary={tr('Definition')}>
          <pre>{object.definition}</pre>
        </Disclosure>
      )}
    </>
  );
}
