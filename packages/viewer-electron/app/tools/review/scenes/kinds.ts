/** Every preview kind, each on its playground sample in its own plane. */
import { selectRow } from '@tests/native/runtime/select-row';
import { pageCall } from '@tests/native/runtime/page-function';
import { buttonState, countOf } from '@tests/native/runtime/page';
import { filePreviewModules } from '@/domain/previews/formats';
import type { BuiltInPreviewKind } from '@/domain/previews/formats';
import { planeInView } from '@tools/review/checks';
import { kindSamples, sampleFiles, sampleFolders } from '@tools/review/samples';
import type { ReviewArea, Scene } from '@tools/review/types';
import { coverageVariants } from '@tools/review/variants';

/** A signature's strokes, as parts of the pad's width and height. */
const signatureLine = Array.from({ length: 40 }, (_, index) => {
  const along = index / 39;
  return [
    0.2 + along * 0.6,
    0.5 - Math.sin(along * 22) * 0.28 * (1 - along * 0.7) + along * 0.08,
  ] as const;
});

/** What every preview keeps, whatever its kind. */
const previewRules = [
  'The plane header is one line; the kind’s main tools show, the rest are in “…”.',
  'The content fills the plane with no collapsed or empty area, in both sizes.',
  'The footer is one line: the name keeps its extension, then kind and size.',
  'Nothing reads “unavailable” without a reason; a failure offers Try Again.',
];

/** What a kind's own plane must also show, from the layout batch (audit section 4). */
const kindRules: Partial<Record<BuiltInPreviewKind, readonly string[]>> = {
  records: ['The data grid, filter and source switch fit the preview.'],
  dbf: ['Field names and row numbers stay readable in the dBASE table.'],
  math: ['The equation, source line and function controls remain legible and reachable.'],
  columnar: [
    'Column names, data and schema actions and null counts remain readable within the plane.',
  ],
  arrays: ['The values, range, units and slice controls stay readable beside the complete image.'],
  scan: [
    'The warning, image and selected value are visible together. No identifying tags are shown.',
  ],
  'rendered-image': ['Both page controls, the page count and the entire second scan are visible.'],
  music: ['The score, parts, time ruler and playback controls fit. It opens paused.'],
  jxl: ['The JPEG XL picture and the image controls fit the plane.'],
  circuit: [
    'The drawing fills the available stage. Units and board layers are readable. The component picker fits within Drawing Details.',
  ],
  map: ['Zoom and Fit are visible. The selected place, coordinates and scale fit the plane.'],
  bibliography: [
    'The reference list and the selected record are both legible, with a way back to Source.',
    'Long titles and field values stay within the plane.',
  ],
  pdf: [
    'The page field shows a three-digit page whole, with no spin arrows; the zoom button keeps one width.',
    'The thumbnails are one Tab stop; outline titles end in “…” on one line.',
  ],
  djvu: ['The page field has no spin arrows and the zoom button keeps one width.'],
  mobi: ['The contents, selected chapter and text agree after page navigation.'],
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
    const file = page.path(sampleFolders.kinds, name);
    await page.waitFor('.folder-explorer .file-scroll [data-file-path]');
    // The sample list extends beyond the virtualized viewport in both sizes.
    if (!(await page.evaluate(selectRow(file))))
      throw new Error('No sample row for ' + label + '.');
    await page.settle();
    await page.palette('Open linked plane');
    await page.waitFor('.preview-host');
    if (kind === 'records' || kind === 'dbf')
      await page.waitFor('.record-grid .data-scroll [role="gridcell"]');
    if (kind === 'mail') {
      await page.waitFor('.mail-frame[sandbox]');
      await page.expectFullyVisible('.mail-header .html-preview-tabs', 'Message views');
      await page.expectFullyVisible('.mail-attachments li', 'File attachment');
    }
    if (kind === 'mobi') {
      await page.waitFor('.epub-chapter');
      await page.button('Next chapter');
      await page.waitFor('.epub-chapter img');
    }
    if (kind === 'math') {
      await page.waitFor('.math-page math');
      await page.button('Plot', '.math-reader');
      await page.waitFor('.function-plot path');
      await page.expectFullyVisible('.function-plot > svg', 'Function graph');
      await page.expectFullyVisible('.function-plot .choice-button > span', 'Plot domain');
      const readable = await page.evaluate(
        pageCall(() => {
          const label = document.querySelector<HTMLElement>('.function-plot .choice-button > span');
          return !!label && label.clientWidth > 0 && label.scrollWidth <= label.clientWidth;
        }),
      );
      if (!readable) throw new Error('The plot domain is cut off.');
    }
    if (kind === 'columnar') {
      await page.waitFor('.columnar-reader .record-grid .data-viewer');
      await page.button('Schema');
      await page.waitFor('.dataset-fields td');
    }
    if (kind === 'arrays') {
      await page.waitFor('.array-field canvas');
      await page.button('Next slice');
      await page.waitFor('.array-values');
    }
    if (kind === 'scan') {
      await page.waitFor('.array-field canvas');
    }
    if (kind === 'rendered-image') {
      await page.waitFor('.image-stage img');
      await page.button('Next page');
      await page.waitFor('.image-stage img');
      await page.expectFullyVisible('.image-stage img', 'Second TIFF page');
    }
    if (kind === 'music') {
      await page.waitFor('.piano-notes svg path[fill]');
      await page.expectFullyVisible('.music-transport', 'Playback controls');
      await page.expectFullyVisible('.piano-scale', 'Timeline labels');
    }
    if (kind === 'jxl') {
      await page.waitFor('.image-stage img');
    }
    if (kind === 'circuit') {
      await page.waitFor('.dxf-viewer[data-drawing-format] .dxf-stage canvas');
      await page.button('Show drawing details');
      await page.waitFor('.dxf-layer');
      await page.expectFullyVisible('.dxf-details header', 'Drawing details header');
    }
    if (kind === 'map') {
      await page.waitFor('.map-canvas path.selected');
      await page.expectFullyVisible('.map-actions', 'Map controls');
    }
    if (kind === 'bibliography') {
      await page.waitFor('.reference-row');
      await page.waitFor('.reference-details h2');
    }
    await page.settle(1500);
  },
});

function fixedPagesScene(type: 'xps' | 'key'): Scene {
  const xps = type === 'xps';
  return {
    id: 'pages-' + type,
    title: xps ? 'Fixed XPS drawing' : 'Keynote saved pages',
    variants: coverageVariants,
    setup: { folder: sampleFolders.kinds, view: 'list' },
    focus: [planeInView],
    covers: { previews: ['embedded'], commands: ['linked'] },
    mustBeTrue: [
      ...previewRules,
      'The page field shows the second page and its control fits in the header.',
      xps
        ? 'The sunset drawing fits its frame with a margin on all four sides.'
        : 'Saved PDF preview and the parts list are visible together.',
    ],
    async steps(page) {
      const file = 'Field notes.' + type;
      await page.waitFor('.folder-explorer .file-scroll [data-file-path]');
      if (!(await page.evaluate(selectRow(page.path(sampleFolders.kinds, file)))))
        throw new Error('Missing document ' + file);
      await page.settle();
      await page.palette('Open linked plane');
      await page.waitFor(xps ? '.fixed-page path' : '.embedded-viewer .pdf-sheet canvas');
      await page.button('Next page');
      if (xps) await page.waitFor('.fixed-page path[fill="#EBC6AA"]');
      await page.settle(900);
      await page.expectFullyVisible('.page-number', 'Page number');
      await page.expectFullyVisible(
        xps ? '.fixed-page' : '.embedded-viewer .pdf-sheet',
        'Fitted document',
      );
    },
  };
}

function savedMessageScene(stage: 'archive' | 'outlook' | 'attachment'): Scene {
  const archive = stage === 'archive';
  return {
    id: 'saved-' + stage,
    title: {
      archive: 'Browser archive',
      outlook: 'Outlook message',
      attachment: 'Attached message',
    }[stage],
    variants: coverageVariants,
    setup: { folder: sampleFolders.kinds, view: 'list' },
    focus: [planeInView],
    covers: { previews: [archive ? 'webarchive' : 'mail'], commands: ['linked'] },
    mustBeTrue: [
      ...previewRules,
      archive
        ? 'The saved page title, body and embedded picture are visible.'
        : 'An attached message opens separately from the file attachments and has a way back.',
    ],
    async steps(page) {
      const file = archive ? 'Coastal study.mhtml' : 'Harbor survey.msg';
      await page.waitFor('.folder-explorer .file-scroll [data-file-path]');
      if (!(await page.evaluate(selectRow(page.path(sampleFolders.kinds, file)))))
        throw new Error('Missing saved sample ' + file);
      await page.settle();
      await page.palette('Open linked plane');
      if (archive) await page.waitFor('.html-preview-frame[sandbox]');
      else {
        await page.waitFor('.mail-frame[sandbox]');
        await page.expectFullyVisible('.mail-related button', 'Attached message');
        if (stage === 'outlook') {
          await page.expectFullyVisible('.mail-attachments li', 'File attachment');
          await page.expectFullyVisible('.mail-header .html-preview-tabs', 'Message views');
          await page.expectFullyVisible('.mail-attachments-all', 'Save all actions');
        }
        if (stage === 'attachment') {
          await page.button('Read attached message Earlier schedule', '.mail-related');
          await page.waitFor('.mail-text');
          await page.expectFullyVisible('.mail-related button', 'Back to original message');
        }
      }
      await page.settle(750);
    },
  };
}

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
    {
      id: 'photoshop-layers',
      title: 'Isolated Photoshop layer',
      variants: coverageVariants,
      setup: { folder: sampleFolders.kinds, view: 'list' },
      focus: [planeInView],
      covers: { previews: ['rendered-image'], commands: ['linked'] },
      mustBeTrue: [
        ...previewRules,
        'The isolated sun is in the upper right on a transparent ground. The layer name and return to the composite fit.',
      ],
      async steps(page) {
        const file = page.path(sampleFolders.kinds, 'Daylight.psd');
        await page.waitFor('.folder-explorer .file-scroll [data-file-path]');
        if (!(await page.evaluate(selectRow(file)))) throw new Error('Missing Photoshop sample.');
        await page.settle();
        await page.palette('Open linked plane');
        await page.waitFor('.photoshop-view[data-layer="0"] .image-stage img');
        await page.waitFor('.layer-toolbar');
        await page.button('Next layer');
        await page.waitFor('.photoshop-view[data-layer="1"] .image-stage img');
        await page.button('Next layer');
        await page.waitFor('.photoshop-view[data-layer="2"] .image-stage img');
        await page.settle(500);
        await page.expectFullyVisible('.layer-toolbar .choice-button', 'Layer choice');
        await page.expectFullyVisible('.image-stage img', 'Sun layer');
      },
    },
    ...['ifczip', 'step'].map((type): Scene => ({
      id: type === 'step' ? 'model-section' : 'model-building',
      title:
        type === 'step'
          ? 'A section through a solid'
          : 'Find a wall by material and inspect its properties',
      variants: coverageVariants,
      setup: { folder: sampleFolders.kinds, view: 'list' },
      covers: { previews: ['model'], commands: ['linked'] },
      focus: [planeInView],
      mustBeTrue: [
        ...previewRules,
        'The geometry and inspector share the view. Section controls, dimensions and selection stay readable.',
      ],
      async steps(page) {
        const file = page.path(
          sampleFolders.kinds,
          type === 'step' ? 'CAD cube.step' : 'Courtyard.ifczip',
        );
        await page.waitFor('.folder-explorer .file-scroll [data-file-path]');
        if (!(await page.evaluate(selectRow(file)))) throw new Error('Missing model sample.');
        await page.settle();
        await page.palette('Open linked plane');
        await page.waitFor('.model-statistics');
        await page.button('Inspect');
        await page.waitFor('.model-part-search');
        if (type === 'step') {
          await page.button('Section X');
          await page.waitFor('.model-inspector input[type="range"]');
        } else {
          await page.type('.model-part-search input', 'cedar');
          await page.button('North wall #110');
          await page.waitFor('.model-part-details');
          await page.expectFullyVisible('.model-part-heading', 'Selected element');
        }
        await page.settle(500);
        await page.expectFullyVisible('.model-inspector-actions', 'Section controls');
        await page.expectFullyVisible('.model-dimensions', 'Dimensions');
      },
    })),
    ...['kicad_sch', 'gbr', 'drl'].map((type): Scene => ({
      id: type === 'kicad_sch' ? 'circuit-schematic' : 'circuit-' + type,
      title: 'Inspect circuit geometry in ' + type,
      variants: coverageVariants,
      setup: { folder: sampleFolders.kinds, view: 'list' },
      covers: { previews: ['circuit'], commands: ['linked'] },
      focus: [planeInView],
      mustBeTrue: [
        ...previewRules,
        'The drawing fills the stage with a clear margin, a scale bar and the format name.',
      ],
      async steps(page) {
        const file = page.path(sampleFolders.kinds, 'Indicators.' + type);
        await page.waitFor('.folder-explorer .file-scroll [data-file-path]');
        if (!(await page.evaluate(selectRow(file)))) throw new Error('Missing circuit sample.');
        await page.settle();
        await page.palette('Open linked plane');
        await page.waitFor('.dxf-viewer[data-drawing-format] .dxf-stage canvas');
        await page.expectFullyVisible('.dxf-info', 'Drawing status');
        await page.settle(500);
      },
    })),
    ...['apng', 'heic'].map((type): Scene => ({
      id: type === 'apng' ? 'animated-frames' : 'photo-companions',
      title: type === 'apng' ? 'Second animation frame' : 'Photo and matching movie',
      variants: coverageVariants,
      setup: { folder: sampleFolders.kinds, view: 'list' },
      covers: { previews: [type === 'apng' ? 'image' : 'rendered-image'], commands: ['linked'] },
      focus: [planeInView],
      mustBeTrue: [
        ...previewRules,
        type === 'apng'
          ? 'The frame time, slider and return to the animation fit.'
          : 'The matching movie is offered below the image by its complete name.',
      ],
      async steps(page) {
        const file = page.path(sampleFolders.kinds, 'Image study.' + type);
        await page.waitFor('.folder-explorer .file-scroll [data-file-path]');
        if (!(await page.evaluate(selectRow(file)))) throw new Error('Missing picture sample.');
        await page.settle();
        await page.palette('Open linked plane');
        await page.waitFor('.image-stage img');
        if (type === 'apng') {
          await page.waitFor('.animation-view .frame-tools');
          await page.button('Inspect Frames');
          await page.waitFor('.still-frame[data-frame="1"] .image-stage img');
          await page.button('Next frame');
          await page.waitFor('.still-frame[data-frame="2"] .image-stage img');
          await page.expectFullyVisible('.frame-tools', 'Frame controls');
        } else {
          await page.waitFor('.photo-companions button');
          await page.expectFullyVisible('.photo-companions button', 'Companion');
        }
        await page.settle(500);
      },
    })),
    ...['audio', 'video'].map((type): Scene => ({
      id: type + '-transcript',
      title: type === 'audio' ? 'Find a timed lyric' : 'Search a video transcript',
      setup: { folder: sampleFolders.kinds, view: 'list' },
      focus: [planeInView],
      variants: coverageVariants,
      covers: { previews: ['media', 'subtitles'], commands: ['linked'] },
      mustBeTrue: [
        ...previewRules,
        'The track, playback controls and transcript search fit together.',
      ],
      async steps(page) {
        const audio = type === 'audio';
        const file = page.path(sampleFolders.kinds, audio ? 'Soft tone.wav' : 'Motion study.mov');
        await page.waitFor('.folder-explorer .file-scroll [data-file-path]');
        if (!(await page.evaluate(selectRow(file)))) throw new Error('Missing media sample.');
        await page.settle();
        await page.palette('Open linked plane');
        await page.waitFor('[data-header-item="transcript"]');
        await page.palette('Show Transcript');
        await page.waitFor('.media-lines button');
        await page.type('.media-search input', audio ? 'fades' : 'pass');
        await page.settle();
        await page.click('.media-lines button');
        await page.waitFor('.media-lines button[aria-current="time"]');
        await page.expectFullyVisible('.media-search', 'Transcript search');
        await page.expectFullyVisible('.media-lines button', 'Matching line');
        await page.expectFullyVisible('.media-preview ' + type, 'Player');
      },
    })),
    fixedPagesScene('xps'),
    fixedPagesScene('key'),
    savedMessageScene('archive'),
    savedMessageScene('outlook'),
    savedMessageScene('attachment'),
    {
      id: 'mailbox-filter',
      title: 'Find a message in a local mailbox',
      setup: { folder: sampleFolders.kinds, view: 'list' },
      focus: [planeInView],
      variants: coverageVariants,
      covers: { previews: ['mail'], commands: ['linked'] },
      mustBeTrue: [...previewRules, 'The sender filter, matches and current message stay visible.'],
      async steps(page) {
        const file = page.path(sampleFolders.kinds, 'Field team.mbox');
        await page.waitFor('.folder-explorer .file-scroll [data-file-path]');
        if (!(await page.evaluate(selectRow(file)))) throw new Error('Missing mailbox sample.');
        await page.settle();
        await page.palette('Open linked plane');
        await page.waitFor('.mailbox-messages button');
        await page.type('.mailbox-filters input', 'field');
        await page.waitFor('.mail-message');
        await page.expectFullyVisible('.mailbox-filters button', 'Clear filters');
        await page.settle(500);
      },
    },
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
      id: 'pdf-fill',
      title: 'Fill in and sign a PDF form',
      variants: coverageVariants,
      mustBeTrue: [
        'The tools are one row under the header, with Save Copy at its end.',
        'The answers stand inside their fields, in the size the form asks for.',
        'The signature stands in its field, with a corner to resize it and a button to remove it.',
      ],
      shows: ['preview.pdf-fill'],
      setup: { folder: sampleFolders.forms, view: 'list' },
      focus: [planeInView],
      covers: { previews: ['pdf'], commands: ['linked'] },
      async steps(page) {
        await page.select(page.path(sampleFolders.forms, sampleFiles.form));
        await page.palette('Open linked plane');
        await page.waitFor('.pdf-sheet canvas');
        await page.palette('Fill and Sign');
        await page.waitFor('.fill-field', 9);
        await page.type('.fill-field[aria-label="Name"]', 'Ștefan Țăranu');
        await page.type(
          '.fill-field[aria-label="Notes"]',
          'Vegetarian lunch, please.\nArriving at 9.',
        );
        await page.type('.fill-field[aria-label="Code"]', 'RO123');
        await page.click('.fill-field[aria-label="I agree"]');
        await page.click('.fill-field[aria-label="size: Medium"]');
        await page.click('.fill-sign');
        await page.waitFor('.signature-pad');
        await page.draw('.signature-pad', signatureLine);
        await page.expectPresent('.signature-pad path', 'The drawn signature shows on the pad.');
        await page.button('Place on Page');
        await page.waitFor('.fill-outline .fill-resize');
        await page.expectNone('dialog[open]', 'The pad closes once the signature is placed.');
        await page.settle(500);
      },
    },
    {
      id: 'pdf-filled-copy',
      title: 'A filled copy, saved beside its form',
      variants: coverageVariants,
      mustBeTrue: ['The copy shows the answer and the drawn line, without any editing frame.'],
      shows: ['preview.pdf-fill'],
      setup: { folder: sampleFolders.forms, view: 'list' },
      focus: [planeInView],
      covers: { previews: ['pdf'], commands: ['linked'] },
      async steps(page) {
        const copy = page.path(sampleFolders.forms, 'Workshop registration filled.pdf');
        await page.select(page.path(sampleFolders.forms, sampleFiles.form));
        await page.palette('Open linked plane');
        await page.waitFor('.pdf-sheet canvas');
        await page.palette('Fill and Sign');
        await page.type('.fill-field[aria-label="Name"]', 'Ștefan Țăranu');
        await page.button('Draw');
        await page.draw('.fill-layer', signatureLine);
        await page.button('Save Copy');
        await page.waitFor(page.row(copy));
        await page.button('Done');
        await page.gone('.fill-bar');
        await page.palette('Close plane');
        await page.select(copy);
        await page.palette('Open linked plane');
        await page.waitFor('.pdf-sheet canvas');
        await page.settle(750);
      },
    },
    {
      id: 'pdf-signature',
      title: 'Draw a signature',
      variants: coverageVariants,
      mustBeTrue: ['The pad is white, its line and buttons are clear, and it says what is kept.'],
      shows: ['preview.pdf-fill'],
      setup: { folder: sampleFolders.forms, view: 'list' },
      focus: ['dialog[open]'],
      covers: { previews: ['pdf'], commands: ['linked'] },
      async steps(page) {
        await page.select(page.path(sampleFolders.forms, sampleFiles.form));
        await page.palette('Open linked plane');
        await page.waitFor('.pdf-sheet canvas');
        await page.palette('Fill and Sign');
        await page.waitFor('.fill-sign');
        await page.button('Signature…');
        await page.waitFor('.signature-pad');
        await page.draw('.signature-pad', signatureLine);
        await page.settle(300);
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
