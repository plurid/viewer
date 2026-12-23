/** The Tool Library's gallery, and each of its tools with something in it. */
import { execFile } from 'node:child_process';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { GalleryToolID } from '@/domain/canvases/gallery';
import { pageCall } from '@tests/native/runtime/page-function';
import { tr } from '@/domain/language/text';
import type { ReviewPage } from '@tools/review/page';
import { shownName } from '@tools/review/page-language';
import { sampleFiles, sampleFolders } from '@tools/review/samples';
import type { ReviewArea, Scene } from '@tools/review/types';
import { coverageVariants } from '@tools/review/variants';

const samples = sampleFolders.samples;
const gray = '/System/Library/ColorSync/Profiles/Generic Gray Profile.icc';
const visits = `Month,Trail walks,Workshops
January,42,12
February,51,18
March,78,17
April,117,26
May,164,31
June,181,24
July,176,15
August,152,11
September,139,28
October,98,33
`;

/** Files to drop on a tool, made in the capture's own profile folder. */
type Drops = (page: ReviewPage, folder: string) => Promise<string[]>;

const toolScene = (
  tool: GalleryToolID,
  title: string,
  mustBeTrue: readonly string[],
  drops?: Drops,
): Scene => ({
  id: 'tool-' + tool,
  title: 'Gallery tool: ' + title,
  mustBeTrue: ['Labels, fields and buttons line up, and no text is cut.', ...mustBeTrue],
  setup: { folder: samples, view: 'list' },
  variants: coverageVariants,
  async steps(page, variant) {
    await page.palette('Tool Library');
    await page.button('Gallery', '.tool-library');
    const shown = shownName(title);
    await page.click(`.tool-gallery button[aria-label="${tr('Add {tool}', { tool: shown })}"]`);
    await page.waitFor('.canvas-plane iframe');
    if (drops) {
      const folder = page.path('Tool samples', tool, variant.id);
      await mkdir(folder, { recursive: true });
      const files = await drops(page, folder);
      await page.evaluate(
        pageCall(
          async (paths: string[], name: string) => {
            const { entries } = await window.viewer.canvasLibrary({ kind: 'list' });
            const { id } = entries.find((entry) => entry.title === name)!;
            for (const path of paths) await window.viewer.canvas({ kind: 'attach', id, path });
          },
          files,
          shown,
        ),
      );
    }
    await page.palette('Fill Workspace');
  },
});

const gallery: Scene = {
  id: 'tool-gallery',
  title: 'The gallery in the Tool Library',
  mustBeTrue: [
    'Each tool has a name, a line that says what it does, who made it, and one Add button.',
    'The buttons share one edge, and the switch between Your Tools and Gallery is on one line.',
  ],
  setup: { folder: samples, view: 'list' },
  covers: { commands: ['tool-library'] },
  focus: ['.tool-library'],
  async steps(page) {
    await page.palette('Tool Library');
    await page.button('Gallery', '.tool-library');
    await page.waitFor('.tool-gallery li');
  },
};

export const toolScenes: ReviewArea = {
  id: 'tools',
  title: 'Gallery tools',
  scenes: [
    gallery,
    toolScene(
      'chart-table',
      'Chart a Table',
      ['Two lines with their own colors, months across, and a table of sums under them.'],
      async (_page, folder) => {
        const file = path.join(folder, 'Visits.csv');
        await writeFile(file, visits);
        return [file];
      },
    ),
    toolScene(
      'compare-pictures',
      'Compare Two Pictures',
      ['The left half is in color and the right half is gray, with a line between them.'],
      async (page, folder) => {
        const before = path.join(folder, 'Before.jpg');
        const after = path.join(folder, 'After.jpg');
        await copyFile(page.path(samples, sampleFiles.picture), before);
        await promisify(execFile)('/usr/bin/sips', ['--matchTo', gray, before, '--out', after]);
        return [before, after];
      },
    ),
    toolScene('cut-list', 'Plan a Cut List', [
      'The bars show the pieces to scale, and the sentence says how many to buy.',
    ]),
    toolScene('box-maker', 'Make a Box', ['Five panels with fingers, named, none overlapping.']),
    toolScene('checklist', 'Keep a Checklist', ['It says there are no steps and how to add one.']),
  ],
};
