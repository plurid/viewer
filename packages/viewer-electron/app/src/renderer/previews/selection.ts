import { tr } from '@/domain/language/text';
import type { WorkPlan } from '@/domain/agents/delegation';
import type { Area } from '@/domain/agents/observation';
import type { FileEntry } from '@/domain/contracts';
import {
  sourceVersion,
  evidenceNavigationSchema,
  type EvidenceAnchor,
} from '@/domain/files/inspection';
import { columnName, type WorkbookRow } from '@/domain/previews/documents/office';
import { rangeLabel, type TableBounds } from '@/domain/previews/documents/table-selection';

export interface SelectionPart {
  name: string;
  text: string;
  anchor?: EvidenceAnchor;
  target?: Area;
}
export interface RegionGeometry {
  viewport: Area;
  area: Area;
}
export type SelectionReader = () => SelectionPart | undefined;

export function projectRegion(viewport: Area, target: Area, area: Area): Area | undefined {
  const x = viewport.x + area.x * viewport.width,
    y = viewport.y + area.y * viewport.height;
  const left = Math.max(x, target.x),
    top = Math.max(y, target.y);
  const width = Math.min(x + area.width * viewport.width, target.x + target.width) - left;
  const height = Math.min(y + area.height * viewport.height, target.y + target.height) - top;
  if (width <= 0 || height <= 0) return;
  return {
    x: (left - target.x) / target.width,
    y: (top - target.y) / target.height,
    width: width / target.width,
    height: height / target.height,
  };
}
function project(part: SelectionPart, geometry?: RegionGeometry): SelectionPart | undefined {
  if (!geometry || !part.target || !part.anchor) return part;
  const { anchor } = part;
  const box = projectRegion(geometry.viewport, part.target, geometry.area);
  if (!box) return;
  const { x, y, width, height } = box;
  const percent = (share: number) => (share * 100).toFixed(2);
  const detail =
    ' · ' +
    tr('Left {left}%, top {top}%, width {width}%, height {height}%', {
      left: percent(x),
      top: percent(y),
      width: percent(width),
      height: percent(height),
    });
  if (anchor.kind === 'pdf')
    return {
      ...part,
      text: part.text + detail,
      anchor: {
        ...anchor,
        region: [
          [x, y],
          [x + width, y],
          [x + width, y + height],
          [x, y + height],
        ],
      },
    };
  if (anchor.kind === 'image')
    return {
      ...part,
      text: part.text + detail,
      anchor: { kind: 'image', ...(anchor.part ? { part: anchor.part } : {}), ...box },
    };
  return part;
}
export function collectSelection(
  file: FileEntry,
  parts: (SelectionPart | undefined)[],
  geometry?: RegionGeometry,
): WorkPlan['evidence'] {
  const evidence: WorkPlan['evidence'] = [];
  let remaining = 31000;
  for (const item of parts) {
    const part = item && project(item, geometry);
    if (!part?.text.trim()) continue;
    if (remaining < 160 || evidence.length >= 14) break;
    const source =
      part.anchor && file.path.startsWith('/')
        ? evidenceNavigationSchema.safeParse({
            path: file.path,
            anchor: part.anchor,
            quote: '',
            version: sourceVersion(file),
          })
        : undefined;
    const text =
      part.text.length <= remaining
        ? part.text
        : part.text.slice(0, remaining - 32) + '\n[Selection shortened]';
    evidence.push({
      name:
        part.name
          .replace(/[\u0000-\u001f]/gu, ' ')
          .trim()
          .slice(0, 200) || tr('Selection'),
      text: text.trim(),
      ...(source?.success ? { source: { ...source.data, quote: '' as const } } : {}),
    });
    remaining -= text.length;
  }
  return evidence;
}
function protectedContent(node: Node) {
  const element = node instanceof Element ? node : node.parentElement;
  return !!element?.closest(
    'input,textarea,button,[contenteditable="true"],[role="dialog"],[aria-hidden="true"]',
  );
}
/** A DOM selection is eligible only when both of its ends belong to this reader. */
export function sourceSelection(host: Element): SelectionPart | undefined {
  const selection = host.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
  const range = selection.getRangeAt(0);
  if (
    !host.contains(range.commonAncestorContainer) ||
    protectedContent(range.startContainer) ||
    protectedContent(range.endContainer)
  )
    return;
  const text = range.toString();
  if (!text.trim()) return;
  const code = range.startContainer.parentElement?.closest('code');
  const line = Number(code?.closest<HTMLElement>('.code-line')?.dataset.index) + 1;
  if (code && Number.isSafeInteger(line) && line > 0) {
    const prefix = range.cloneRange();
    prefix.selectNodeContents(code);
    prefix.setEnd(range.startContainer, range.startOffset);
    const start = prefix.toString().length;
    const end = start + text.split('\n', 1)[0]!.length;
    return {
      name: tr('Selected code · Line ') + line,
      text,
      anchor: { kind: 'text', line, start, end },
    };
  }
  return { name: tr('Selected text'), text };
}

export function cellSelection(
  sheet: string | undefined,
  range: TableBounds,
  rows: readonly WorkbookRow[],
): SelectionPart {
  const address = rangeLabel(range),
    lines: string[] = [];
  let size = 0;
  const { fromColumn, fromRow, toColumn, toRow } = range;
  const name = [sheet || tr('Table'), address].join(' · ');
  outer: for (const row of rows) {
    if (row.row < fromRow || row.row > toRow) continue;
    for (const cell of row.cells) {
      if (cell.column < fromColumn || cell.column > toColumn) continue;
      if (size >= 24000 || lines.length >= 256) {
        lines.push('[Range shortened]');
        break outer;
      }
      const value =
        cell.formula !== undefined && !cell.cached
          ? '[No cached value]'
          : JSON.stringify(cell.value);
      const line = [
        columnName(cell.column) + row.row,
        value,
        cell.formatted && cell.formatted !== cell.value
          ? tr('Displayed ') + JSON.stringify(cell.formatted)
          : '',
        cell.formula !== undefined
          ? tr('Formula ') + JSON.stringify(cell.formula || '[Shared formula]')
          : '',
      ]
        .filter(Boolean)
        .join(' · ');
      lines.push(line);
      size += line.length;
    }
  }
  const first = rows[0]?.row ?? 1,
    last = rows.at(-1)?.row ?? 0;
  if (fromRow < first || toRow > last) lines.push('[Only loaded cells are included]');
  return {
    name,
    text: lines.join('\n') || '[No values in this selection]',
    anchor: { kind: 'cells', sheet, row: fromRow, column: fromColumn },
  };
}
