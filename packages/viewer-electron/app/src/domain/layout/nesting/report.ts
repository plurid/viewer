/**
 * The nesting report as a layout plan of rectangles, paths and text: a summary with the parts and
 * sheets tables and the estimate's assumptions, then each sheet drawn to scale with its part
 * numbers. A4 landscape throughout.
 */
import { currentLanguage, inSentence, tr } from '@/domain/language/text';
import {
  layoutLimits,
  type LayoutItem,
  type LayoutPage,
  type LayoutTransform,
} from '@/domain/layout/plan';
import type { CuttingEstimate } from './estimate';
import type { Box } from './nest';
import type { Part } from './parts';
import {
  areaText,
  countText,
  durationText,
  gapText,
  lengthText,
  moneyText,
  percentText,
  sizeText,
  speedText,
  unitSymbol,
  weightText,
} from './format';
import { apply, insideRing, placementMatrix } from './geometry';
import { sheetLength, sheetWidth } from './nest';
import type { Offcut } from './offcut';
import { offcutOf, reusableSide } from './offcut';
import {
  processLabels,
  sheetName,
  type CuttingSettings,
  type Placement,
  type SheetSize,
} from './plan';
import type { LengthUnit } from './plan';

export interface ReportPart {
  /** Its number on the sheets and in the tables. */
  number: number;
  name: string;
  file: string;
  part: Part;
  requested: number;
  placed: number;
}
export interface ReportSheet {
  size: SheetSize;
  price: number;
  placements: readonly Placement[];
  /** Material area of its parts. */
  area: number;
  /** The box around its parts. */
  bounds: Box;
}
export interface NestingReport {
  title: string;
  date: string;
  parts: readonly ReportPart[];
  sheets: readonly ReportSheet[];
  estimate: CuttingEstimate;
  cutting: CuttingSettings;
  margin: number;
  spacing: number;
  /** The closest two parts, from the exact check. */
  closest: number;
  units: LengthUnit;
}

const page = { width: 842, height: 595, margin: 36 } as const;
const ink = '#202733',
  muted = '#546071',
  line = '#d5dbe2',
  accent = '#337396',
  fill = '#dcebf4',
  mark = '#386731';

/** "1250 × 2180 mm, reusable", or "None" when the parts reach every edge. */
export function offcutText(offcut: Offcut | undefined, units: LengthUnit): string {
  if (!offcut) return 'None';
  return `${sheetName(offcut, units)} ${unitSymbol(units)}, ${offcut.reusable ? 'reusable' : 'too small to keep'}`;
}

export function nestingReport(report: NestingReport): LayoutTransform {
  const pages: LayoutPage[] = [...summaryPages(report)];
  // Reserve the margin rectangle on each sheet before assigning the remaining path coordinates.
  let remaining = layoutLimits.pathNumbers - report.sheets.length * 8;
  const costs = report.parts.map(({ part }) => {
    const paths = [...part.rings, ...part.paths, ...part.marks];
    return { items: paths.length, coordinates: paths.reduce((sum, path) => sum + path.length, 0) };
  });
  for (const [index, sheet] of report.sheets.entries()) {
    let items = 0,
      coordinates = 0;
    for (const placement of sheet.placements) {
      const cost = costs[placement.part]!;
      items += cost.items;
      coordinates += cost.coordinates;
    }
    // Leave room for title, sheet, margin, legend and a note on dense drawings.
    const available = layoutLimits.itemsPerPage - 100;
    const detail =
      coordinates > remaining || items > available
        ? 'positions'
        : items + sheet.placements.length > available
          ? 'outlines'
          : 'numbered';
    if (detail !== 'positions') remaining -= coordinates;
    pages.push(sheetPage(report, sheet, index, detail));
  }
  return { kind: 'layout', format: 'pdf', dpi: 300, quality: 90, title: report.title, pages };
}

const text = (
  value: string,
  x: number,
  y: number,
  options: {
    size?: number;
    color?: string;
    bold?: boolean;
    align?: 'start' | 'center' | 'end';
    width?: number;
  } = {},
): LayoutItem => ({
  kind: 'text',
  text: value.slice(0, layoutLimits.textLength) || ' ',
  x,
  y,
  size: options.size ?? 9,
  color: options.color ?? ink,
  align: options.align ?? 'start',
  weight: options.bold ? 'bold' : 'regular',
  ...(options.width ? { maxWidth: options.width } : {}),
});
const rule = (x: number, y: number, width: number, color = line): LayoutItem => ({
  kind: 'rect',
  frame: { x, y, width, height: 0.75 },
  fill: color,
  lineWidth: 0,
});

interface Column {
  title: string;
  width: number;
  align?: 'start' | 'end';
}
/** Rows of a table from `y`; returns the rows that did not fit above `bottom`. */
function table(
  items: LayoutItem[],
  columns: readonly Column[],
  rows: readonly string[][],
  y: number,
  bottom: number,
): { y: number; rest: string[][] } {
  const height = 15;
  let x = page.margin;
  for (const column of columns) {
    const edge = column.align === 'end' ? x + column.width - 6 : x;
    items.push(
      text(column.title, edge, y, {
        size: 8,
        color: muted,
        align: column.align,
        width: column.width - 6,
      }),
    );
    x += column.width;
  }
  y += 5;
  items.push(rule(page.margin, y, page.width - 2 * page.margin));
  let index = 0;
  for (; index < rows.length && y + height <= bottom; index++) {
    y += height;
    x = page.margin;
    rows[index]!.forEach((cell, c) => {
      const column = columns[c]!;
      const edge = column.align === 'end' ? x + column.width - 6 : x;
      items.push(text(cell, edge, y - 4, { align: column.align, width: column.width - 6 }));
      x += column.width;
    });
    items.push(rule(page.margin, y + 2, page.width - 2 * page.margin, '#eef0f4'));
  }
  return { y: y + height, rest: rows.slice(index) };
}

function summaryPages(report: NestingReport): LayoutPage[] {
  const { estimate, cutting, units } = report;
  const unit = unitSymbol(units);
  const requested = report.parts.reduce((sum, part) => sum + part.requested, 0),
    placed = report.parts.reduce((sum, part) => sum + part.placed, 0);
  const material = report.sheets.reduce(
    (sum, sheet) => sum + sheet.size.width * sheet.size.height,
    0,
  );
  const area = report.sheets.reduce((sum, sheet) => sum + sheet.area, 0);
  const formats = new Map<string, number>();
  for (const sheet of report.sheets)
    formats.set(sheetName(sheet.size, units), (formats.get(sheetName(sheet.size, units)) ?? 0) + 1);
  const items: LayoutItem[] = [];
  let y = page.margin + 18;
  items.push(text(report.title, page.margin, y, { size: 18, bold: true }));
  y += 16;
  items.push(text(`${report.date} · Viewer`, page.margin, y, { color: muted }));
  y += 28;
  const figures: [string, string][] = [
    ['Sheets', [...formats].map(([name, count]) => `${count} × ${name} ${unit}`).join(', ')],
    [
      'Material used',
      `${percentText(material ? area / material : 0)} of ${areaText(material, units)}`,
    ],
    [
      'Parts placed',
      `${placed.toLocaleString(currentLanguage())} of ${requested.toLocaleString(currentLanguage())}`,
    ],
    ['Cut length', lengthText(estimate.cutLength, units)],
    ['Pierces', estimate.pierces.toLocaleString(currentLanguage())],
    ['Cutting time', durationText(estimate.minutes)],
    [
      'Cost',
      tr('{moneyText} (sheets {moneyText2}, machine {moneyText3})', {
        moneyText: moneyText(estimate.total, cutting.currency),
        moneyText2: moneyText(estimate.material, cutting.currency),
        moneyText3: moneyText(estimate.machine, cutting.currency),
      }),
    ],
  ];
  if (cutting.density > 0 && cutting.thickness > 0)
    figures.push([
      'Weight',
      tr('{weightText} of parts from {weightText2} of sheet', {
        weightText: weightText(estimate.partWeight, units),
        weightText2: weightText(estimate.sheetWeight, units),
      }),
    ]);
  for (const [label, value] of figures) {
    items.push(text(label, page.margin, y, { color: muted }));
    items.push(text(value, page.margin + 110, y, { width: page.width - 2 * page.margin - 110 }));
    y += 14;
  }
  y += 16;
  items.push(text('Sheets', page.margin, y, { size: 11, bold: true }));
  y += 18;
  const sheetRows = report.sheets.map((sheet, index) => [
    String(index + 1),
    `${sheetName(sheet.size, units)} ${unit}`,
    String(sheet.placements.length),
    percentText(sheet.area / (sheet.size.width * sheet.size.height)),
    offcutText(offcutOf(sheet.bounds, sheet.size, report.spacing), units),
  ]);
  const sheetColumns: Column[] = [
    { title: tr('Sheet'), width: 50 },
    { title: tr('Format'), width: 140 },
    { title: tr('Parts'), width: 60, align: 'end' },
    { title: tr('Used'), width: 60, align: 'end' },
    { title: tr('Offcut'), width: 220 },
  ];
  const partColumns: Column[] = [
    { title: tr('No.'), width: 34 },
    { title: tr('Part'), width: 170 },
    { title: tr('File name'), width: 150 },
    { title: tr('Size'), width: 120 },
    { title: tr('Requested'), width: 62, align: 'end' },
    { title: tr('Placed'), width: 50, align: 'end' },
    { title: tr('Area'), width: 64, align: 'end' },
    { title: tr('Cut length'), width: 62, align: 'end' },
    { title: tr('Pierces'), width: 58, align: 'end' },
  ];
  const partRows = report.parts.map((part) => [
    String(part.number),
    part.name,
    part.file,
    sizeText(part.part.width, part.part.height, units),
    String(part.requested),
    String(part.placed),
    areaText(part.part.area, units),
    lengthText(part.part.cutLength, units),
    String(part.part.pierces),
  ]);
  const pages: LayoutPage[] = [];
  const bottom = page.height - page.margin;
  let sheetsLeft = sheetRows,
    partsLeft = partRows;
  let current = items;
  const next = () => {
    pages.push({ width: page.width, height: page.height, items: current });
    current = [];
    y = page.margin + 14;
  };
  while (sheetsLeft.length) {
    const done = table(current, sheetColumns, sheetsLeft, y, bottom);
    sheetsLeft = done.rest;
    y = done.y + 16;
    if (sheetsLeft.length) next();
  }
  current.push(text('Parts', page.margin, y, { size: 11, bold: true }));
  y += 18;
  while (partsLeft.length) {
    const done = table(current, partColumns, partsLeft, y, bottom);
    partsLeft = done.rest;
    y = done.y + 16;
    if (partsLeft.length) next();
  }
  const assumptions = [
    tr('{value} {thickness} mm, {toLowerCase}: {speedText}, {pierce} s per pierce', {
      value: cutting.material ? tr(cutting.material) : tr('Material'),
      thickness: cutting.thickness,
      toLowerCase: inSentence(processLabels[cutting.process]),
      speedText: speedText(cutting.speed, units),
      pierce: cutting.pierce,
    }) +
      (cutting.kerf ? tr(', kerf {gapText}', { gapText: gapText(cutting.kerf, units) }) : '') +
      tr(', machine {moneyText} an hour.', {
        moneyText: moneyText(cutting.rate, cutting.currency),
      }),
    'Cutting time is cut length divided by speed, plus the pierce time for every closed loop and open path.',
    'Rapid moves, lead-ins, marking and setup are not included. The speeds are typical values: check them against your machine.',
    tr('Parts are at least {gapText} apart and {gapText2} from the sheet edge.', {
      gapText: gapText(report.spacing, units),
      gapText2: gapText(report.margin, units),
    }) +
      (Number.isFinite(report.closest)
        ? tr(' The exact check found the closest two {gapText} apart.', {
            gapText: gapText(report.closest, units),
          })
        : ''),
    tr(
      'An offcut is the largest piece one straight cut across the sheet takes off, the cut at the spacing from the parts; it is reusable when both its sides reach {lengthText}.',
      { lengthText: lengthText(reusableSide, units) },
    ),
    ...(estimate.markLength
      ? [
          tr('Marking lines: {lengthText}, not timed.', {
            lengthText: lengthText(estimate.markLength, units),
          }),
        ]
      : []),
  ];
  if (y + 18 + assumptions.length * 13 > bottom) next();
  current.push(text('Assumptions', page.margin, y, { size: 11, bold: true }));
  y += 16;
  for (const sentence of assumptions) {
    current.push(
      text(sentence, page.margin, y, { color: muted, width: page.width - 2 * page.margin }),
    );
    y += 13;
  }
  pages.push({ width: page.width, height: page.height, items: current });
  return pages;
}

function sheetPage(
  report: NestingReport,
  sheet: ReportSheet,
  index: number,
  detail: 'positions' | 'outlines' | 'numbered',
): LayoutPage {
  const items: LayoutItem[] = [];
  const length = sheetLength(sheet.size),
    width = sheetWidth(sheet.size);
  items.push(
    text(
      tr('Sheet {value} of {count} · {sheetName} {unitSymbol} · {percentText} used · {countText}', {
        value: index + 1,
        count: report.sheets.length,
        sheetName: sheetName(sheet.size, report.units),
        unitSymbol: unitSymbol(report.units),
        percentText: percentText(sheet.area / (length * width)),
        countText: countText(sheet.placements.length, 'part'),
      }),
      page.margin,
      page.margin + 12,
      { size: 12, bold: true },
    ),
  );
  const top = page.margin + 30,
    legendHeight = 60;
  const room = {
    width: page.width - 2 * page.margin,
    height: page.height - top - page.margin - legendHeight,
  };
  const scale = Math.min(room.width / length, room.height / width);
  const left = page.margin + (room.width - length * scale) / 2;
  const toPage = (x: number, y: number): [number, number] => [
    left + x * scale,
    top + (width - y) * scale,
  ];
  items.push({
    kind: 'rect',
    frame: { x: left, y: top, width: length * scale, height: width * scale },
    stroke: ink,
    lineWidth: 0.75,
  });
  if (report.margin > 0)
    items.push(
      polygon(
        [
          toPage(report.margin, report.margin),
          toPage(length - report.margin, report.margin),
          toPage(length - report.margin, width - report.margin),
          toPage(report.margin, width - report.margin),
        ],
        { stroke: '#9fabb9', lineWidth: 0.4, dash: [2, 2] },
      ),
    );
  const byIndex = new Map(report.parts.map((part, at) => [at, part]));
  // At most one dot per grid cell. This is a location guide, never a cutting outline.
  const occupied = new Set<number>();
  for (const placement of sheet.placements) {
    const entry = byIndex.get(placement.part)!,
      part = entry.part;
    const m = placementMatrix(placement.rotation, placement.mirror, placement.x, placement.y);
    if (detail === 'positions') {
      const at = apply(m, part.label);
      const column = Math.max(0, Math.min(89, Math.floor((at.x * 90) / length)));
      const row = Math.max(0, Math.min(49, Math.floor((at.y * 50) / width)));
      const index = row * 90 + column;
      if (!occupied.has(index)) {
        occupied.add(index);
        const [x, y] = toPage(at.x, at.y);
        items.push({
          kind: 'rect',
          frame: { x: x - 1.25, y: y - 1.25, width: 2.5, height: 2.5 },
          fill: accent,
          lineWidth: 0,
        });
      }
      continue;
    }
    const mapped = (values: readonly number[]) => {
      const points: [number, number][] = [];
      for (let i = 0; i < values.length; i += 2) {
        const p = apply(m, { x: values[i]!, y: values[i + 1]! });
        points.push(toPage(p.x, p.y));
      }
      return points;
    };
    // Outlines first, holes on top of them in white.
    const outer = part.rings.filter((ring) => outerRing(ring, part.rings));
    for (const ring of outer)
      items.push(polygon(mapped(ring), { fill, stroke: accent, lineWidth: 0.4 }));
    for (const ring of part.rings)
      if (!outer.includes(ring))
        items.push(polygon(mapped(ring), { fill: '#ffffff', stroke: accent, lineWidth: 0.4 }));
    for (const path of part.paths)
      items.push(polygon(mapped(path), { stroke: accent, lineWidth: 0.4 }, false));
    for (const path of part.marks)
      items.push(polygon(mapped(path), { stroke: mark, lineWidth: 0.3 }, false));
    if (detail === 'outlines') continue;
    const at = apply(m, part.label);
    const [x, y] = toPage(at.x, at.y);
    const size = Math.max(4, Math.min(9, Math.min(part.width, part.height) * scale * 0.35));
    items.push(
      text(String(entry.number), x, y + size * 0.35, { size, align: 'center', color: ink }),
    );
  }
  // The legend: each part's number and name, with its count on this sheet.
  const counts = new Map<number, number>();
  for (const placement of sheet.placements)
    counts.set(placement.part, (counts.get(placement.part) ?? 0) + 1);
  let lx = page.margin,
    ly = page.height - page.margin - legendHeight + 18;
  for (const [part, count] of [...counts].sort((a, b) => a[0] - b[0])) {
    const entry = byIndex.get(part)!;
    const label = `${entry.number}  ${entry.name} × ${count}`;
    const widthGuess = Math.min(250, 8 + label.length * 4.6);
    if (lx + widthGuess > page.width - page.margin) {
      lx = page.margin;
      ly += 12;
      if (ly > page.height - page.margin) break;
    }
    items.push(text(label, lx, ly, { size: 8, color: muted, width: widthGuess }));
    lx += widthGuess + 12;
  }
  if (detail !== 'numbered')
    items.push(
      text(
        detail === 'positions'
          ? 'Location overview. Each dot marks one or more nearby parts. See the sheet DXF for exact outlines and marks.'
          : 'Part numbers are omitted on this dense sheet. The sheet DXF contains all outlines and marks.',
        page.margin,
        page.height - page.margin + 10,
        {
          size: 7,
          color: muted,
        },
      ),
    );
  return { width: page.width, height: page.height, items };
}
/** An outline, not a hole: inside an even number of the part's other rings. */
function outerRing(ring: readonly number[], rings: readonly (readonly number[])[]): boolean {
  let depth = 0;
  for (const other of rings) if (other !== ring && insideRing(ring[0]!, ring[1]!, other)) depth++;
  return depth % 2 === 0;
}
function polygon(
  points: readonly [number, number][],
  style: { fill?: string; stroke?: string; lineWidth: number; dash?: [number, number] },
  closed = true,
): LayoutItem {
  return {
    kind: 'path',
    points: points.flatMap(([x, y]) => [round(x), round(y)]),
    closed,
    ...(style.fill ? { fill: style.fill } : {}),
    ...(style.stroke ? { stroke: style.stroke } : {}),
    lineWidth: style.lineWidth,
    ...(style.dash ? { dash: style.dash } : {}),
  };
}
const round = (value: number) => Math.round(value * 100) / 100;
