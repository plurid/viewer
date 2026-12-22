import type { WorkbookRow } from '@/domain/previews/documents/office';

export interface RecordTable {
  label: string;
  headers: string[];
  rows: WorkbookRow[];
  notice?: string;
  facts?: string[];
}
export const recordLimit = 50_000;
export const cellLimit = 300_000;

export function rowOf(row: number, values: string[]): WorkbookRow {
  return { row, cells: values.map((value, i) => ({ column: i + 1, value })) };
}
export function lineLimit(limited: boolean) {
  return limited
    ? 'Reached the table limit. Open the source to check additional records or fields.'
    : '';
}
