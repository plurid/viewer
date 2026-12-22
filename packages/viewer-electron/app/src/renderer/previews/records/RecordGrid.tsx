import { tr, trMessage } from '@/domain/language/text';
import type { RecordTable } from '@/domain/previews/records/table';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { DataTable } from '@/renderer/previews/DataTable';
import './records.css';

export function RecordGrid({ table, context }: { table: RecordTable; context: PreviewContext }) {
  const anchor = context.evidence?.anchor;
  return (
    <section className="record-grid" aria-label={table.label}>
      {!!table.facts?.length && (
        <div className="record-facts tabular">
          {table.label === tr('Transactions') ? tr('All transactions · ') : ''}
          {table.facts.map(trMessage).join(' · ')}
        </div>
      )}
      {table.notice && <p className="inline-warning">{trMessage(table.notice)}</p>}
      {table.headers.length && table.rows.length ? (
        <DataTable
          label={table.label}
          rows={table.rows}
          headers={table.headers}
          numbered
          state={context.state}
          anchor={anchor?.kind === 'cells' ? anchor : undefined}
        />
      ) : (
        <p className="inline-warning">{tr('No readable records found.')}</p>
      )}
    </section>
  );
}
