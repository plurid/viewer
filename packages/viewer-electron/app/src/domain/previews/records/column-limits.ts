import { ReaderRefusal } from '@/domain/previews/reader-problem';

export function capacity(ok: unknown): asserts ok {
  if (!ok)
    throw new ReaderRefusal('This dataset exceeds the local preview limit. Try a smaller export.');
}
export function valid(ok: unknown): asserts ok {
  if (!ok)
    throw new ReaderRefusal(
      'These column data are incomplete or unsupported. Try exporting to Parquet or Arrow IPC.',
    );
}

export const maxBytes = 48 * 1024 * 1024;
export const displayedRows = 5000;
export const displayedColumns = 100;
export const displayedCells = 100_000;

export interface DataColumns {
  format: string;
  count: number;
  fields: { name: string; type: string }[];
  value(row: number, col: number): unknown;
}
