import { parquetMetadata, parquetRead, parquetSchema, snappyUncompress } from 'hyparquet';
import type { AsyncBuffer } from 'hyparquet';
import {
  decompressBrotli,
  decompressGzip,
  decompressLz4Raw,
  decompressZstd,
} from 'hyparquet-compressors';
import { asView, type PreviewBytes } from '@/domain/previews/data/bytes';
import {
  capacity,
  displayedCells,
  displayedColumns,
  displayedRows,
  maxBytes,
  valid,
  type DataColumns,
} from './column-limits';

function previewFile(source: PreviewBytes): AsyncBuffer {
  let reads = 0,
    remaining = maxBytes;
  return {
    byteLength: source.size,
    async slice(start, end = source.size) {
      valid(
        Number.isSafeInteger(start) &&
          Number.isSafeInteger(end) &&
          start >= 4 &&
          end <= source.size &&
          end >= start,
      );
      remaining -= end - start;
      capacity(++reads <= 512 && remaining >= 0);
      return new Uint8Array(await source.read(start, end - start)).buffer;
    },
  };
}

export async function parquetColumns(source: PreviewBytes): Promise<DataColumns> {
  const magic = 0x31524150;
  valid(source.size >= 12);
  const tail = asView(await source.read(source.size - 8, 8));
  valid(
    tail.getUint32(4, true) === magic &&
      asView(await source.read(0, 4)).getUint32(0, true) === magic,
  );
  const length = tail.getUint32(0, true);
  capacity(length <= 4 * 1024 * 1024);
  valid(length && length <= source.size - 12);
  const footer = await source.read(source.size - 8 - length, length + 8);
  const metadata = parquetMetadata(new Uint8Array(footer), { geoparquet: false });
  capacity(metadata.schema.length <= 4096 && metadata.row_groups.length <= 8192);
  const fields = parquetSchema(metadata).children.map(({ element }) => ({
    name: element.name,
    type: element.logical_type?.type ?? element.converted_type ?? element.type ?? 'Group',
  }));
  const count = Number(metadata.num_rows);
  valid(
    fields.length &&
      Number.isSafeInteger(count) &&
      count >= 0 &&
      new Set(fields.map((f) => f.name)).size === fields.length,
  );
  const columns = fields.slice(0, displayedColumns).map((f) => f.name);
  const end = Math.min(displayedRows, Math.floor(displayedCells / columns.length), count);
  let available = 0,
    bytes = 0,
    values = 0;
  for (const group of metadata.row_groups) {
    if (available >= end) break;
    valid(group.num_rows >= 0);
    available += Number(group.num_rows);
    capacity(available <= 4_000_000);
    for (const chunk of group.columns) {
      const column = chunk.meta_data;
      valid(
        !chunk.file_path && column && column.total_uncompressed_size >= 0 && column.num_values >= 0,
      );
      if (!columns.includes(column.path_in_schema[0]!)) continue;
      bytes += Number(column.total_uncompressed_size);
      values += Number(column.num_values);
      capacity(bytes <= maxBytes && values <= 5_000_000);
    }
  }
  valid(available >= end);
  let remaining = maxBytes;
  const bounded =
    (decode: (data: Uint8Array, length: number) => Uint8Array) =>
    (data: Uint8Array, length: number) => {
      capacity(Number.isInteger(length) && length >= 0 && (remaining -= length) >= 0);
      return decode(data, length);
    };
  let records: unknown[][] = [];
  if (end)
    await parquetRead({
      file: previewFile(source),
      metadata,
      rowEnd: end,
      rowFormat: 'array',
      columns,
      compressors: {
        SNAPPY: bounded((data, len) => {
          const output = new Uint8Array(len);
          snappyUncompress(data, output);
          return output;
        }),
        GZIP: bounded(decompressGzip),
        BROTLI: bounded(decompressBrotli),
        ZSTD: bounded((data, len) => decompressZstd(data, new Uint8Array(len))),
        LZ4_RAW: bounded(decompressLz4Raw),
      },
      onComplete(rows) {
        records = rows;
      },
    });
  valid(records.length === end);
  return { format: 'Parquet', count, fields, value: (r, c) => records[r]![c] };
}
