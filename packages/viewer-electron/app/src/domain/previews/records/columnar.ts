import { tr } from '@/domain/language/text';
import type { PreviewBytes } from '@/domain/previews/data/bytes';
import { plural } from '@/domain/plural';
import { rowOf, type RecordTable } from './table';
import { capacity, displayedCells, displayedColumns, displayedRows, valid } from './column-limits';
import { parquetColumns } from './parquet';
import { arrowColumns } from './arrow';

export interface ColumnarDocument {
  table: RecordTable;
  schema: RecordTable;
}
function formatValue(value: unknown, level = 0): string {
  if (value == null) return 'null';
  if (typeof value === 'string') return value.length > 4096 ? value.slice(0, 4095) + '…' : value;
  if (typeof value !== 'object') return String(value);
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Uint8Array) return value.length + ' bytes';
  if (level > 2) return '…';
  if (ArrayBuffer.isView(value)) return value.byteLength + ' bytes';
  const items = Array.isArray(value)
    ? value.slice(0, 10).map((i) => formatValue(i, level + 1))
    : Object.keys(value)
        .slice(0, 10)
        .map((k) => k.slice(0, 100) + ' = ' + formatValue(Reflect.get(value, k), level + 1));
  return formatValue(
    (Array.isArray(value) ? '[' : '{') +
      items.join(', ') +
      (Array.isArray(value) && value.length > items.length ? ', …' : '') +
      (Array.isArray(value) ? ']' : '}'),
  );
}

export async function readColumnar(
  source: PreviewBytes,
  extension: string,
): Promise<ColumnarDocument> {
  const dataset =
    extension === 'parquet' || extension === 'pq'
      ? await parquetColumns(source)
      : await arrowColumns(source, extension);
  const { count, fields, format } = dataset;
  valid(fields.length && Number.isSafeInteger(count) && count >= 0);
  capacity(fields.length <= 2048 && fields.every((f) => f.name.length <= 512));
  const selected = fields.slice(0, displayedColumns);
  const rows: RecordTable['rows'] = [];
  const nulls = selected.map(() => 0);
  const max = Math.min(count, displayedRows, Math.floor(displayedCells / selected.length));
  let remaining = 4_000_000;
  let truncated = false;
  for (let row = 0; row < max; row++) {
    const values = selected.map((_, col) => {
      const value = dataset.value(row, col);
      if (value == null) nulls[col]!++;
      if (typeof value === 'string' && value.length > 4096) truncated = true;
      const label = formatValue(value);
      remaining -= label.length;
      return label;
    });
    rows.push(rowOf(row + 1, values));
    if (remaining <= 0) break;
  }
  const facts = [format, plural(count, 'row', 'rows'), plural(fields.length, 'column', 'columns')];
  const notice = [
    rows.length < count || selected.length < fields.length
      ? tr('Showing the first {rows} and {columns}. Counts refer to these rows.', {
          rows: plural(rows.length, 'row'),
          columns: plural(selected.length, 'column'),
        })
      : '',
    truncated ? tr('Long text is shortened.') : '',
  ]
    .filter(Boolean)
    .join(' ');
  return {
    table: { label: tr('Data'), facts, rows, headers: selected.map((x) => x.name), notice },
    schema: {
      label: tr('Schema'),
      facts,
      notice,
      headers: [tr('Field'), tr('Type'), tr('Nulls in preview')],
      rows: fields.map((field, i) =>
        rowOf(i + 1, [field.name, field.type, nulls[i]?.toString() ?? '']),
      ),
    },
  };
}
