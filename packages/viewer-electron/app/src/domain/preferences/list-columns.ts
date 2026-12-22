import { tr } from '@/domain/language/text';
import type { ListColumn, UIPreferences } from '@/domain/contracts';

export const listColumns: { id: ListColumn; label: string; width: number; visible: boolean }[] = [
  { id: 'name', label: tr('Name'), width: 0, visible: true },
  { id: 'modified', label: tr('Date Modified'), width: 190, visible: true },
  { id: 'created', label: tr('Date Created'), width: 190, visible: false },
  { id: 'kind', label: tr('Kind'), width: 96, visible: true },
  { id: 'extension', label: tr('Extension'), width: 80, visible: false },
  { id: 'size', label: tr('Size'), width: 95, visible: true },
  { id: 'git', label: 'Git', width: 80, visible: false },
];
export const columnMinimum = (column: ListColumn) => (column === 'name' ? 120 : 60);
export const columnMaximum = (column: ListColumn) => (column === 'name' ? 1600 : 600);
export function columnWidth(column: ListColumn, width: number): number {
  return Math.max(columnMinimum(column), Math.min(columnMaximum(column), Math.round(width)));
}
export function visibleListColumns(
  preferences: Pick<UIPreferences['list'], 'visible'> & { order?: ListColumn[] },
  gitEnabled = false,
): ListColumn[] {
  const columns = listColumns
    .filter(
      (column) =>
        (column.id !== 'git' || gitEnabled) &&
        (column.id === 'name' || preferences.visible[column.id]),
    )
    .map((column) => column.id);
  if (!preferences.order) return columns;
  return [...new Set(['name' as const, ...preferences.order, ...columns])].filter((column) =>
    columns.includes(column),
  );
}
export function listLayout(
  columns: readonly ListColumn[],
  widths: UIPreferences['list']['widths'],
) {
  return {
    template: columns
      .map((column) =>
        column === 'name' && !widths.name ? 'minmax(200px, 1fr)' : `${widths[column]}px`,
      )
      .join(' '),
    // Includes the shared 18px insets; the vertical scrollbar gutter is added by CSS.
    minimum: columns.reduce((total, column) => total + (widths[column] || 200), 36),
  };
}
