import { tr, trMessage, currentLanguage } from '@/domain/language/text';
import { PreviewToolbar, usePreviewCommands } from '@/renderer/previews/controls';
import { useMemo, useState } from 'react';
import type { ColumnarDocument } from '@/domain/previews/records/columnar';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { binaryLoader } from '@/renderer/previews/binary/reader';
import { BinaryDocument } from '@/renderer/previews/binary/BinaryDocument';
import { RecordGrid } from '@/renderer/previews/records/RecordGrid';

const load = binaryLoader<ColumnarDocument>(
  () =>
    new Worker(new URL('../records/columnar.worker.ts', import.meta.url), {
      type: 'module',
      name: currentLanguage(),
    }),
  tr('Column processing'),
);

function Columns({ context, doc }: { context: PreviewContext; doc: ColumnarDocument }) {
  const [schema, inspect] = useState(false);
  const { table } = doc;
  usePreviewCommands(
    context,
    useMemo(
      () => [
        {
          id: 'dataset-toggle-schema',
          label: () => (schema ? tr('Show Dataset Rows') : tr('Show Dataset Schema')),
          aliases: ['column types', 'null counts'],
          run: () => inspect(!schema),
        },
      ],
      [schema],
    ),
  );
  return (
    <section className="columnar-reader" aria-label={tr('Dataset')}>
      <PreviewToolbar context={context}>
        <button
          className={!schema ? 'selected' : ''}
          aria-pressed={!schema}
          onClick={() => inspect(false)}
        >
          {tr('Data')}
        </button>
        <button
          className={schema ? 'selected' : ''}
          aria-pressed={schema}
          onClick={() => inspect(true)}
        >
          {tr('Schema')}
        </button>
        <span data-header-detail="">{table.facts?.join(' · ')}</span>
      </PreviewToolbar>
      {schema ? (
        <div className="dataset-fields">
          {table.notice && <p className="inline-warning">{trMessage(table.notice)}</p>}
          <table aria-label={tr('Schema')}>
            <thead>
              <tr>
                {doc.schema.headers.map((header) => (
                  <th key={header} scope="col">
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {doc.schema.rows.map(({ cells, row }) => (
                <tr key={row}>
                  {cells.map((cell) => (
                    <td key={cell.column}>{cell.value}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <RecordGrid context={context} table={{ ...table, facts: [] }} />
      )}
    </section>
  );
}
export default function ColumnarPreview(context: PreviewContext) {
  return (
    <BinaryDocument context={context} load={load} label={tr('dataset')}>
      {(doc) => <Columns context={context} doc={doc} />}
    </BinaryDocument>
  );
}
