/**
 * Readable names for inspection facts: those desktop/files/inspection.ts measures and the document
 * metadata the readers return. People read them in Inspect file and in workflow results; agents and
 * the CLI keep the raw keys, which are the contract.
 */
import { tr } from '@/domain/language/text';
const factLabels: Readonly<Record<string, string>> = {
  bytes: tr('Size'),
  kind: tr('Kind'),
  characters: tr('Characters'),
  drawingWidth: tr('Drawing width'),
  drawingHeight: tr('Drawing height'),
  drawingUnits: tr('Drawing units'),
  entities: tr('Entities'),
  layers: tr('Layers'),
  contourLength: tr('Contour length'),
  closedContourArea: tr('Closed contour area'),
  width: tr('Width'),
  height: tr('Height'),
  pixels: tr('Pixels'),
  worksheets: tr('Worksheets'),
  cells: tr('Cells'),
  formulas: tr('Formulas'),
  missingCachedValues: tr('Formulas without saved values'),
  rows: tr('Rows'),
  columns: tr('Columns'),
  pages: tr('Pages'),
  messages: 'Messages',
  // PDF information keys arrive lowercased (desktop/previews/formats.ts)
  creationdate: tr('Created'),
  moddate: tr('Modified'),
  pdfformatversion: tr('PDF version'),
  url: tr('Address'),
};

/** "missingCachedValues" reads "Formulas without saved values"; an unknown "pageCount", "Page count". */
export function factLabel(key: string): string {
  if (Object.hasOwn(factLabels, key)) return factLabels[key]!;
  const words = key
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  return words ? words[0]!.toUpperCase() + words.slice(1) : key;
}
