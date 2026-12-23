/** Read Codes…: the codes of a folder's images and PDFs in one table. */
import { planeInView } from '@tools/review/checks';
import { codeSample, sampleFolders } from '@tools/review/samples';
import type { ReviewArea, Scene } from '@tools/review/types';
import { coverageVariants } from '@tools/review/variants';

const table: Scene = {
  id: 'read-codes-table',
  title: 'The codes of a folder in one table',
  mustBeTrue: [
    'Each code is one row: its file, its kind and what it holds. The columns line up.',
    'The Wi-Fi password is said to be left out; nothing opened by being read.',
    'The toolbar stays one line, with the counts between Read Again and the table’s buttons.',
  ],
  setup: { folder: codeSample.folder, view: 'list' },
  variants: coverageVariants,
  covers: { commands: ['read-codes'] },
  focus: [planeInView],
  async steps(page) {
    await page.palette('Read Codes…');
    // the real reader: macOS Vision in its helper; three cells a row, as no label
    // is on a page or repeated
    await page.waitFor('.codes-table [role="gridcell"]', codeSample.labels.length * 3, 30000);
    await page.expectText('Read Again', 'The reading is over.');
    // a narrow table cuts long content; the bar under it shows the selected cell whole
    await page.click('.codes-table [id$="-2-3"] .workbook-cell');
    await page.expectText('left out', 'The password is said to be left out.');
    if (await page.shows('river-levels-2026'))
      throw new Error('The Wi-Fi password is in the table.');
    await page.expectFullyVisible('.codes-toolbar', 'The toolbar');
  },
};

const none: Scene = {
  id: 'read-codes-none',
  title: 'A folder of PDFs with no code in them',
  mustBeTrue: [
    'The plane says in words that no code was found.',
    'The files read without a code are counted under it, and Save as CSV is greyed out.',
  ],
  setup: { folder: sampleFolders.forms, view: 'list' },
  variants: coverageVariants,
  covers: { commands: ['read-codes'] },
  focus: [planeInView],
  async steps(page) {
    await page.palette('Read Codes…');
    await page.waitFor('.codes-plane .codes-left-out', 1, 60000);
    // the count shows from the first file on, the answer once every file is read
    await page.gone('.codes-status progress', 60000);
    await page.expectText('No codes found', 'The plane says nothing was found.');
    await page.expectText('without a code', 'The files read are counted.');
  },
};

export const codes: ReviewArea = {
  id: 'codes',
  title: 'QR codes and barcodes',
  scenes: [table, none],
};
