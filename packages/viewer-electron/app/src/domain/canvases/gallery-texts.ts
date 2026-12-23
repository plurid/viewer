import { currentLanguage, inEnglish, isEnglish, tr } from '@/domain/language/text';
import type { GalleryToolID } from './gallery';

/**
 * What the pages of the gallery's tools say. A page holds its English and runs apart from Viewer, so
 * it is handed the texts of the interface's language once, as the tool is added.
 */
const pageTexts: Readonly<Record<GalleryToolID, () => string[]>> = {
  'chart-table': () => [
    tr('Chart a Table'),
    tr('Drop a CSV or TSV file here. Its first row names the columns.'),
    tr('File to chart'),
    tr('Along the bottom'),
    tr('Draw as'),
    tr('Lines'),
    tr('Bars'),
    tr('Points'),
    tr('Save Summary…'),
    tr('Chart'),
    tr('Column'),
    tr('Values'),
    tr('Sum'),
    tr('Average'),
    tr('Lowest'),
    tr('Highest'),
    tr('Column {index}'),
    tr('This file has no rows under its first one.'),
    tr('Rows drawn: the first {limit} of {total}.'),
    tr('{name} summary'),
  ],
  'compare-pictures': () => [
    tr('Compare Two Pictures'),
    tr('Drop two pictures here: the one before, then the one after.'),
    tr('Before'),
    tr('After'),
    tr('Swap'),
    tr('Show as'),
    tr('Divider'),
    tr('Side by side'),
    tr('Difference'),
    tr('Both are {size} pixels.'),
    tr(
      'Before is {size} pixels and after is {size2}: the second is drawn at the size of the first.',
    ),
    tr('One of these pictures could not be shown.'),
    tr('{name} is here. Drop the second picture.'),
  ],
  'cut-list': () => [
    tr('Plan a Cut List'),
    tr('Type each length once with how many you need. All lengths use the same unit.'),
    tr('Stock length'),
    tr('Saw cut'),
    tr('Unit'),
    tr('Piece'),
    tr('Length'),
    tr('Count'),
    tr('Add Piece'),
    tr('Remove'),
    tr('Save Cut List…'),
    tr('Leg'),
    tr('Long rail'),
    tr('Short rail'),
    tr('Type the length of the stock you buy.'),
    tr('Type the width of the saw cut, or 0.'),
    tr('{name} is longer than the stock.'),
    tr('A piece is longer than the stock.'),
    tr('Plan up to {limit} pieces at a time.'),
    tr('Add a piece to plan its cuts.'),
    tr('Buy {count} × {length}. {share} is used; {rest} is cuts and offcuts.'),
    tr('{length} left'),
    tr('Stock number'),
    tr('Cut number'),
    tr('Length ({unit})'),
    tr('Cut list'),
  ],
  'box-maker': () => [
    tr('Make a Box'),
    tr(
      'Outside sizes, in millimeters. The box is open at the top. Cut a small test joint first: every sheet and laser differs.',
    ),
    tr('Width'),
    tr('Depth'),
    tr('Height'),
    tr('Sheet thickness'),
    tr('Finger width'),
    tr('Beam width'),
    tr('Save DXF…'),
    tr('The five panels'),
    tr('Front wall'),
    tr('Back wall'),
    tr('Left wall'),
    tr('Right wall'),
    tr('Floor'),
    tr('Check the sizes: one is missing or outside what the box can be.'),
    tr('The sheet is too thick for a box this small.'),
    tr('Make the fingers at least as wide as the sheet is thick.'),
    tr('That is more fingers than one drawing can hold. Make them wider.'),
    tr('Inside: {size}.'),
    tr('Box {size}'),
  ],
  checklist: () => [
    tr('Checklist'),
    tr('Drop a Markdown or text file to take its lines, or type your own.'),
    tr('New step'),
    tr('Add'),
    tr('Untick All'),
    tr('Save as Markdown…'),
    tr('No steps yet.'),
    tr('{done} of {total} done'),
    tr('Up'),
    tr('Down'),
    tr('Remove'),
    tr('Add the lines of {name}'),
  ],
};

/** The English of a tool's page: what its page may ask for. */
export const galleryPageEnglish = (id: GalleryToolID): string[] => inEnglish(pageTexts[id]);

const emptyTexts = /(<script id="texts" type="application\/json">)\s*\{\}\s*(<\/script>)/;

/** A tool's page with its texts in the interface's language; in English, the page as it is. */
export function galleryPage(id: GalleryToolID, html: string): string {
  if (isEnglish()) return html;
  const translated = pageTexts[id]();
  const texts = Object.fromEntries(
    galleryPageEnglish(id).map((english, index) => [english, translated[index]!]),
  );
  // a "<" would let a text close the block it is in
  const block = JSON.stringify({ language: currentLanguage(), texts }, null, 2).replaceAll(
    '<',
    '\\u003c',
  );
  return html.replace(
    emptyTexts,
    (_, open: string, close: string) => `${open}\n${block}\n${close}`,
  );
}
