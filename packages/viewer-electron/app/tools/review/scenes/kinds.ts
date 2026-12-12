/** Every preview kind, each on its playground sample in its own plane. */
import { pageCall } from '../../../tests/native/runtime/page-function';
import { buttonState, countOf } from '../../../tests/native/runtime/page';
import { filePreviewModules } from '../../../src/domain/previews/formats';
import type { BuiltInPreviewKind } from '../../../src/domain/previews/formats';
import { planeInView } from '../checks';
import { kindSamples, sampleFiles, sampleFolders } from '../samples';
import type { ReviewArea, Scene } from '../types';
import { coverageVariants } from '../variants';

/** What every preview keeps, whatever its kind. */
const previewRules = [
  'The plane header is one line; the kind’s main tools show, the rest are in “…”.',
  'The content fills the plane with no collapsed or empty area, in both sizes.',
  'The footer is one line: the name keeps its extension, then kind and size.',
  'Nothing reads “unavailable” without a reason; a failure offers Try Again.',
];

/** What a kind's own plane must also show, from the layout batch (audit section 4). */
const kindRules: Partial<Record<BuiltInPreviewKind, readonly string[]>> = {
  bibliography: [
    'The reference list and the selected record are both legible, with a way back to Source.',
    'Long titles and field values stay within the plane.',
  ],
  pdf: [
    'The page field shows a three-digit page whole, with no spin arrows; the zoom button keeps one width.',
    'The thumbnails are one Tab stop; outline titles end in “…” on one line.',
  ],
  djvu: ['The page field has no spin arrows and the zoom button keeps one width.'],
  epub: ['The “3 / 24” counter keeps one width as chapters change.'],
  office: [
    'More is a menu with no checked row; the sheet tabs sit at the bottom in Sheet and Layout.',
    'Next stays under the pointer as the row range changes.',
  ],
  archive: ['Each row shows its entry’s own name first, keeping its extension, then its folder.'],
  mail: ['Each attachment chip is one line: its name keeps its extension, then a readable kind.'],
  torrent: ['File names lose their middle and keep their extension.'],
  text: ['The line-number gutter is wide enough for the last line’s number.'],
  media: [
    'The player has its full height from the start; Open buttons show only if loading is slow.',
  ],
  sqlite: ['The table list’s selection runs to its right edge: no empty scroll track.'],
};

/** Kinds a run must not open yet, and why. */
const held: Partial<Record<BuiltInPreviewKind, string>> = {};

const kindScene = (kind: BuiltInPreviewKind, label: string): Scene => ({
  id: 'kind-' + kind,
  title: 'Preview: ' + label,
  mustBeTrue: [...previewRules, ...(kindRules[kind] ?? [])],
  setup: { folder: sampleFolders.kinds, view: 'list' },
  variants: coverageVariants,
  covers: { previews: [kind], commands: ['linked'] },
  focus: [planeInView],
  ...(held[kind] ? { blocked: held[kind] } : {}),
  async steps(page) {
    const name = kindSamples[kind];
    if (!name) throw new Error('The playground makes no sample for ' + label + '.');
    await page.select(page.path(sampleFolders.kinds, name));
    await page.palette('Open linked plane');
    await page.waitFor('.preview-host');
    if (kind === 'bibliography') {
      await page.waitFor('.reference-row');
      await page.waitFor('.reference-details h2');
    }
    await page.settle(1500);
  },
});

function researchScene(stage: 'save' | 'basket' | 'start' | 'results'): Scene {
  return {
    id: 'research-' + stage,
    title: {
      save: 'Save and reuse research searches',
      basket: 'Research in Collections and Basket',
      start: 'Review saved research folders',
      results: 'Search references in a collection plane',
    }[stage],
    variants: coverageVariants,
    mustBeTrue: [
      'The search for Patel covers the Research folder and its subfolders.',
      'The collection name, filter and actions fit at both window sizes.',
    ],
    setup: { folder: sampleFolders.research, view: 'list' },
    focus: stage === 'save' || stage === 'basket' ? ['dialog[open]'] : [planeInView],
    covers: {
      previews: ['bibliography'],
      commands: stage === 'save' || stage === 'results' ? ['linked'] : ['linked', 'collections'],
    },
    async steps(page) {
      await page.select(page.path(sampleFolders.research, 'Sources.bib'));
      await page.palette('Open linked plane');
      await page.waitFor('.reference-list');
      await page.button('Folder Libraries');
      await page.button('Subfolders');
      await page.waitFor('.reference-row', 6);
      await page.type('.reference-tools input', 'author:Patel');
      await page.button('Collections…');
      await page.type('.research-collections input', 'River studies');
      await page.button('Save Search');
      await page.gone('.research-collections');
      if (stage === 'save' || stage === 'results') {
        await page.button('Collections…');
        await page.waitFor('.research-collections .project-control-row');
      } else {
        await page.palette('Collections and Basket…');
        await page.waitFor('.collections-body .project-control-row', 2);
        await page.scrollIntoView('.collections-body .project-control-row:last-child');
      }
      if (stage === 'start' || stage === 'results') {
        await page.button('Open Plane');
        await page.waitFor('.research-start');
        if (stage === 'results') {
          await page.button('Search Folders');
          await page.waitFor('.reference-row', 4);
          await page.waitFor('.reference-actions > .button-secondary');
        }
      }
      await page.settle(750);
    },
  };
}

export const kinds: ReviewArea = {
  id: 'kinds',
  title: 'Preview kinds',
  scenes: [
    ...filePreviewModules.map((module) => kindScene(module.id, module.label)),
    researchScene('save'),
    researchScene('basket'),
    researchScene('start'),
    researchScene('results'),
    {
      id: 'zotero-library',
      title: 'Connect to the local Zotero library',
      variants: coverageVariants,
      mustBeTrue: [
        'The Zotero plane starts disconnected and explains how to enable local access.',
        'The Connect to Zotero button fits in the plane.',
      ],
      setup: { folder: sampleFolders.research, view: 'list' },
      focus: [planeInView],
      covers: { commands: ['zotero-library'] },
      async steps(page) {
        await page.palette('Open Zotero Library');
        await page.waitFor('.zotero-start');
        await page.settle(750);
      },
    },
    {
      id: 'metadata-lookup',
      title: 'Review the identifier before an online lookup',
      variants: coverageVariants,
      mustBeTrue: [
        'The DOI and arXiv options are both visible.',
        'The dialog names the provider and shows the identifier before any request.',
      ],
      setup: { folder: sampleFolders.research, view: 'list' },
      focus: ['dialog[open]'],
      covers: { previews: ['bibliography'], commands: ['linked'] },
      async steps(page) {
        await page.select(page.path(sampleFolders.research, 'Sources.bib'));
        await page.palette('Open linked plane');
        await page.waitFor('.reference-details');
        await page.button('Look Up Metadata…');
        await page.waitFor('.metadata-lookup .research-actions button', 2);
        await page.settle(500);
      },
    },
    {
      id: 'pdf-research',
      title: 'Look up paper details from PDF research',
      variants: coverageVariants,
      mustBeTrue: ['Paper details and the lookup button fit alongside the page.'],
      setup: { folder: sampleFolders.samples, view: 'list' },
      focus: [planeInView],
      covers: { previews: ['pdf'], commands: ['linked'] },
      async steps(page) {
        await page.select(page.path(sampleFolders.samples, sampleFiles.pdf));
        await page.palette('Open linked plane');
        await page.waitFor('.pdf-scroll');
        await page.palette('Show PDF Research');
        await page.waitFor('.pdf-research article button');
        await page.settle(750);
      },
    },
    {
      id: 'manuscript-citations',
      title: 'Check manuscript citations',
      variants: coverageVariants,
      mustBeTrue: [
        'Each citation key shows its lines and whether it matched.',
        'Both library names appear for an ambiguous key.',
      ],
      setup: { folder: sampleFolders.research, view: 'list' },
      focus: [planeInView],
      covers: { previews: ['text'], commands: ['linked'] },
      async steps(page) {
        await page.select(page.path(sampleFolders.research, 'Field report.md'));
        await page.palette('Open linked plane');
        await page.waitFor('.markdown');
        await page.palette('Check Citations');
        await page.waitFor('.citation-result', 3);
        await page.waitFor('.citation-link', 3);
        await page.settle(750);
      },
    },
    {
      id: 'manuscript-resolution',
      title: 'Choose a reference for an ambiguous key',
      variants: coverageVariants,
      mustBeTrue: [
        'The Resolved filter shows one key and Ambiguous shows zero.',
        'The chosen atlas offers Clear Choice and the other offers Use for Export.',
      ],
      setup: { folder: sampleFolders.research, view: 'list' },
      focus: [planeInView],
      covers: { previews: ['text'], commands: ['linked'] },
      async steps(page) {
        await page.select(page.path(sampleFolders.research, 'Field report.md'));
        await page.palette('Open linked plane');
        await page.waitFor('.markdown');
        await page.palette('Check Citations');
        await page.waitFor('.citation-result', 3);
        await page.button('Ambiguous 1');
        await page.clickFirst('.citation-choice > .button-secondary');
        await page.waitFor('.citation-choice[data-chosen="true"]');
        await page.settle(500);
      },
    },
    {
      id: 'manuscript-export',
      title: 'Preview cited references before export',
      variants: coverageVariants,
      mustBeTrue: [
        'The suggested BibTeX file contains one reference despite two citations of that work.',
        'The missing and ambiguous keys are counted before Copy or Save As.',
      ],
      setup: { folder: sampleFolders.research, view: 'list' },
      focus: ['dialog[open]'],
      covers: { previews: ['text'], commands: ['linked'] },
      async steps(page) {
        await page.select(page.path(sampleFolders.research, 'Field report.md'));
        await page.palette('Open linked plane');
        await page.waitFor('.markdown');
        await page.palette('Check Citations');
        await page.waitFor('.citation-result', 3);
        await page.button('Export Cited…');
        await page.waitFor('.cited-export pre');
        await page.settle(500);
      },
    },
    {
      id: 'manuscript-zotero',
      title: 'Choose Zotero for a manuscript citation check',
      variants: coverageVariants,
      mustBeTrue: [
        'The source selector and citation count remain visible above the connection instructions.',
        'The connection waits for a person to choose Connect to Zotero.',
      ],
      setup: { folder: sampleFolders.research, view: 'list' },
      focus: [planeInView],
      covers: { previews: ['text'], commands: ['linked'] },
      async steps(page) {
        await page.select(page.path(sampleFolders.research, 'Field report.md'));
        await page.palette('Open linked plane');
        await page.waitFor('.markdown');
        await page.palette('Check Citations');
        await page.waitFor('.citation-result', 3);
        await page.button('Folder libraries', '.manuscript-citations');
        await page.button('Zotero Library', '.choice-menu');
        await page.waitFor('.manuscript-citations .zotero-start');
        await page.settle(750);
      },
    },
    {
      id: 'citation-graph',
      title: 'Citation graph across subfolders',
      variants: coverageVariants,
      mustBeTrue: [
        'The central article is connected to its authors, related works, a PDF and manuscript lines.',
        'Two files named Sources.bib are distinguished by their folders.',
      ],
      setup: { folder: sampleFolders.research, view: 'list' },
      focus: [planeInView],
      covers: { previews: ['bibliography'], commands: ['linked'] },
      async steps(page) {
        await page.select(page.path(sampleFolders.research, 'Sources.bib'));
        await page.palette('Open linked plane');
        await page.waitFor('.reference-list');
        await page.button('Citation Graph');
        await page.waitFor('.graph-center');
        await page.button('Subfolders');
        await page.waitFor('.graph-person', 2);
        const expected = { person: 2, work: 2, paper: 1, citation: 2 };
        let pages = 0;
        for (;;) {
          for (const kind of Object.keys(expected) as (keyof typeof expected)[])
            expected[kind] -= await page.evaluate(countOf('.graph-' + kind));
          if ((await page.evaluate(buttonState('Next links', '.graph-tools'))) !== 'enabled') break;
          if (++pages > 3) throw new Error('Unexpected extra page of connections.');
          await page.button('Next links');
        }
        if (Object.values(expected).some((count) => count !== 0))
          throw new Error('The graph does not show all seven expected connections.');
        for (let i = 0; i < pages; i++) await page.button('Previous links');
        await page.settle(750);
      },
    },
    {
      id: 'folder-libraries',
      title: 'References across libraries',
      variants: coverageVariants,
      mustBeTrue: [
        'Each result names its library.',
        'Related records and links to the manuscript show below the actions.',
      ],
      setup: { folder: sampleFolders.research, view: 'list' },
      focus: [planeInView],
      covers: { previews: ['bibliography'], commands: ['linked'] },
      async steps(page) {
        await page.select(page.path(sampleFolders.research, 'Sources.bib'));
        await page.palette('Open linked plane');
        await page.waitFor('.reference-list');
        await page.button('Folder Libraries');
        await page.waitFor('.reference-row', 4);
        await page.button('Find Citations');
        await page.waitFor('.reference-connections .citation-link', 3);
        await page.evaluate(
          pageCall(() => {
            const details = document.querySelector('.reference-details')!;
            const links = details.querySelector('.reference-connections')!;
            const frame = details.getBoundingClientRect();
            const bounds = links.getBoundingClientRect();
            if (bounds.bottom > frame.bottom) details.scrollBy(0, bounds.top - frame.top - 8);
          }),
        );
        await page.settle(750);
      },
    },
  ],
};
