import { z } from 'zod';
import type { ViewingTask } from './preview-coverage';

export interface Check {
  selector: string;
  text?: string[];
  /** Action before checking content. */
  button?: string;
  pixels?: 'image' | 'page' | 'video' | 'audio' | 'array' | 'plot' | 'model';
  width?: number;
  height?: number;
  /** An expected pixel on a same-origin display copy, independent of screen scaling. */
  sample?: [x: number, y: number, red: number, green: number, blue: number, alpha: number];
}
export interface PreviewTrial extends ViewingTask {
  file?: string;
  innerExtension?: 'txt';
  restored?:
    | 'Previous page'
    | 'Previous chapter'
    | 'Materials'
    | 'Previous slice'
    | 'Previous note'
    | 'Show Composite'
    | 'Show Animation';
  format: string;
  checks: Check[];
}

/** Synthetic controls for regressions. Weights express test priorities, not usage frequencies. */
function task(
  format: string,
  weight: number,
  checks: Check[],
  audience = 'everyday',
): PreviewTrial {
  const restored = { pdf: 'Previous page', epub: 'Previous chapter', xlsx: 'Materials' } as const;
  return {
    format,
    id: format.replace(/[._]/gu, '-'),
    audience,
    weight,
    checks,
    maxMs: 8000,
    repetitions: 2,
    ...(Object.hasOwn(restored, format)
      ? { restored: restored[format as keyof typeof restored] }
      : {}),
  };
}
function arrayTask(format: string, first: string, next: string, medical = false): PreviewTrial {
  return {
    ...task(
      format,
      1,
      [
        ...(medical ? [{ selector: '.array-reader', text: ['diagnosis', 'identifiers'] }] : []),
        { selector: '.array-field', pixels: 'array' },
        { selector: '.array-values strong', text: [first] },
        { selector: '.array-values strong', button: 'Next slice', text: [next] },
      ],
      medical ? 'medicine' : 'science',
    ),
    restored: 'Previous slice',
  };
}
export const viewingTasks: PreviewTrial[] = [
  ...['xps', 'oxps'].map((format): PreviewTrial => ({
    ...task(format, 1, [
      { selector: '.fixed-page path[fill="#BBDAD7"]' },
      { selector: '.fixed-page path[fill="#EBC6AA"]', button: 'Next page' },
    ]),
    restored: 'Previous page',
  })),
  {
    ...task('key', 2, [
      { selector: '.embedded-caption', text: ['Keynote presentation', 'Saved PDF preview'] },
      { selector: '.pdf-sheet', text: ['spatial project brief'], pixels: 'page' },
      { selector: '.pdf-sheet', button: 'Next page', text: ['Nylon', 'Spacer'], pixels: 'page' },
    ]),
    restored: 'Previous page',
  },
  task('msg', 3, [
    { selector: '.mail-header', text: ['Harbor survey', 'Zoë Rivers', 'Notes.txt', 'Sketch.png'] },
    { selector: '.mail-frame[sandbox]' },
    { selector: '.mail-text', button: 'Plain text', text: ['west pier'] },
    { selector: '.mail-text', button: 'Read attached message Earlier schedule', text: ['10:15'] },
    { selector: '.mail-subject', button: 'Back to original message', text: ['Harbor survey'] },
    { selector: '.mail-frame[sandbox]', button: 'HTML' },
  ]),
  ...['mht', 'mhtml'].map((format) =>
    task(format, 1, [
      { selector: '.saved-page-address', text: ['A coastal study'] },
      { selector: '.html-preview-frame[sandbox]' },
    ]),
  ),
  task('pdf', 20, [
    { selector: '.pdf-sheet', text: ['spatial project brief'], pixels: 'page' },
    { button: 'Next page', selector: '.pdf-sheet', text: ['Spacer', 'Nylon'], pixels: 'page' },
  ]),
  ...['jpg', 'png', 'heic', 'svg'].map((ext, index) =>
    task(ext, index < 2 ? 8 : 3, [
      { selector: '.image-stage img', pixels: 'image', width: 640, height: 480 },
    ]),
  ),
  {
    ...task('tif', 2, [
      { selector: '.image-stage img', pixels: 'image', width: 320, height: 420 },
      {
        selector: '.image-stage img',
        button: 'Next page',
        pixels: 'image',
        width: 420,
        height: 320,
      },
    ]),
    restored: 'Previous page',
  },
  {
    ...task(
      'psd',
      1,
      [
        {
          selector: '.photoshop-view[data-layer="0"] .image-stage img',
          pixels: 'image',
          width: 320,
          height: 220,
        },
        {
          selector: '.photoshop-view[data-layer="1"] .image-stage img',
          button: 'Next layer',
          pixels: 'image',
          sample: [0, 0, 94, 194, 180, 255],
        },
        {
          selector: '.photoshop-view[data-layer="2"] .image-stage img',
          button: 'Next layer',
          pixels: 'image',
          sample: [244, 68, 246, 183, 91, 255],
        },
      ],
      'design',
    ),
    restored: 'Show Composite',
  },
  {
    ...task('apng', 1, [
      { selector: '.animation-view .image-stage img', pixels: 'image' },
      {
        selector: '.still-frame[data-frame="1"] .image-stage img',
        button: 'Inspect Frames',
        pixels: 'image',
      },
      {
        selector: '.still-frame[data-frame="2"] .image-stage img',
        button: 'Next frame',
        pixels: 'image',
        sample: [320, 294, 215, 165, 107, 255],
      },
    ]),
    restored: 'Show Animation',
  },
  task('docx', 10, [
    { button: 'Reading', selector: '.office-document', text: ['spatial workbench', 'Nylon, 8 mm'] },
  ]),
  task('xlsx', 8, [
    { button: 'Sheet', selector: '.data-scroll', text: ['Spacer', '132'] },
    { button: 'Notes', selector: '.data-scroll', text: ['Saved values are displayed'] },
  ]),
  task('csv', 5, [{ selector: '.data-scroll', text: ['Aluminum', 'Nylon, white', '24'] }]),
  task('txt', 6, [{ selector: '.code-scroll', text: ['keep the folder'] }]),
  task('md', 3, [{ selector: '.markdown', text: ['Field notes', 'Review'] }]),
  ...['mobi', 'azw', 'azw3', 'prc'].map((format) => ({
    ...task(format, 1, [
      { selector: '.epub-chapter', text: ['Winter', 'Pears in the cellar'] },
      { button: 'Next chapter', selector: '.epub-chapter', text: ['Spring', 'first blossoms'] },
      { selector: '.epub-chapter img', pixels: 'image' },
    ]),
    restored: 'Previous chapter' as const,
  })),
  task('epub', 2, [
    { selector: '.epub-chapter', text: ['Look around'] },
    { button: 'Next chapter', selector: '.epub-chapter', text: ['Compare alternatives'] },
  ]),
  ...['geojson', 'topojson', 'gpx', 'kml'].map((ext) =>
    task(
      ext,
      1,
      [
        {
          selector: '.map-details',
          text: [
            ext === 'gpx' ? 'Morning walk' : 'Picnic spot',
            ext === 'topojson' ? '0.00000°' : '48.85660°',
          ],
        },
        { selector: '.map-canvas path.selected' },
      ],
      'geography',
    ),
  ),
  ...['ofx', 'qfx', 'qbo'].map((ext) =>
    task(
      ext,
      1,
      [{ selector: '.record-grid', text: ['EUR 37.70', 'Stationery', 'Refund'] }],
      'accounting',
    ),
  ),
  task('qif', 1, [{ selector: '.record-grid', text: ['-45.70', 'Stationery'] }], 'accounting'),
  task(
    'ubl',
    1,
    [{ selector: '.record-grid', text: ['Payable EUR 40.80', 'Print paper'] }],
    'accounting',
  ),
  task(
    'dbf',
    1,
    [{ selector: '.record-grid', text: ['Panneau', '120.40', 'Spacer'] }],
    'accounting',
  ),
  task('jsonl', 1, [{ selector: '.record-grid', text: ['open', 'preview'] }], 'software'),
  task(
    'ndjson',
    1,
    [{ selector: '.record-grid', text: ['9007199254740993', 'preview'] }],
    'software',
  ),
  task(
    'har',
    1,
    [{ selector: '.record-grid', text: ['GET', 'https://example.org/Field.txt'] }],
    'software',
  ),
  task(
    'tex',
    1,
    [
      { selector: '.math-page', text: ['Quadratic growth'] },
      { selector: '.math-page math msup' },
      { selector: '.function-plot path', button: 'Plot' },
    ],
    'mathematics',
  ),
  task('mml', 1, [{ selector: '.math-page math mfrac' }], 'mathematics'),
  ...['parquet', 'pq', 'arrow', 'arrows', 'feather'].map((ext) =>
    task(
      ext,
      1,
      [
        { selector: '.record-grid', text: ['Ridge', '9007199254740993'] },
        { selector: '.dataset-fields', text: ['Nulls in preview', 'depth'], button: 'Schema' },
      ],
      'data',
    ),
  ),
  ...['npy', 'npz'].map((ext) => arrayTask(ext, '19', '-99')),
  ...['fits', 'fts'].map((ext) => arrayTask(ext, 'Missing', '50.5')),
  ...['nc', 'netcdf'].map((ext) => arrayTask(ext, '273', '279')),
  ...['h5', 'hdf5', 'nc4'].map((ext) => arrayTask(ext, '273.5', '276.5')),
  task(
    'mat',
    1,
    [
      { selector: '.array-field', pixels: 'array' },
      { selector: '.array-values strong', text: ['1'] },
    ],
    'science',
  ),
  ...['dcm', 'dicom'].map((ext) => arrayTask(ext, '28', '-208', true)),
  ...['nii', 'nii.gz'].map((ext) => arrayTask(ext, '4.5', '-54.5', true)),
  ...['mid', 'midi', 'musicxml', 'mxl'].map((ext): PreviewTrial => ({
    ...task(
      ext,
      1,
      [
        { selector: '.music-viewer', text: ['Daybreak', '37 notes', '120 BPM'] },
        { selector: '.piano-notes path[fill]' },
        { selector: '.music-facts', button: 'Next note', text: ['G4'] },
      ],
      'music',
    ),
    restored: 'Previous note',
  })),
  task(
    'jxl',
    1,
    [{ selector: '.image-stage img', pixels: 'image', width: 640, height: 480 }],
    'design',
  ),
  ...['kicad_pcb', 'kicad_mod', 'kicad_sch', 'gbr', 'gbl', 'gto', 'gko', 'drl', 'exc', 'xln'].map(
    (ext) =>
      task(
        ext,
        1,
        [
          { selector: '.dxf-viewer[data-drawing-format] .dxf-stage', pixels: 'page' },
          {
            selector: '.dxf-info',
            text: [
              'mm',
              ext.startsWith('kicad') ? 'KiCad' : ext.startsWith('g') ? 'Gerber' : 'Excellon',
            ],
          },
        ],
        'engineering',
      ),
  ),
  task('zip', 5, [{ selector: '.archive-scroll', text: ['README.md', 'materials.csv'] }]),
  ...['7z', 'rar', 'txz', 'tbz2', 'tzst', 'iso', 'cpio', 'ar', 'xar'].map((ext, index) =>
    task(
      ext,
      1,
      [
        { selector: '.archive-scroll', text: ['Field.txt'] },
        {
          selector: '.archive-child .code-scroll',
          button: 'Field.txt',
          text: ['A walk by the river.'],
        },
      ],
      index < 2 ? 'everyday' : 'software',
    ),
  ),
  ...['xz', 'bz2', 'zst'].map((ext) => ({
    ...task(
      ext,
      1,
      [{ selector: '.compressed-viewer .code-scroll', text: ['A walk by the river.'] }],
      'software',
    ),
    innerExtension: 'txt' as const,
  })),
  ...['cb7', 'cbr'].map((ext) =>
    task(ext, 1, [
      { selector: '.archive-scroll', text: ['Page 1.png'] },
      {
        selector: '.archive-child .image-stage img',
        button: 'Page 1.png',
        pixels: 'image',
        width: 32,
        height: 40,
      },
    ]),
  ),
  task(
    'cab',
    1,
    [
      { selector: '.archive-scroll', text: ['Field.txt'] },
      {
        selector: '.archive-child .code-scroll',
        button: 'Field.txt',
        text: ['A walk by the river.'],
      },
    ],
    'software',
  ),
  task('pkg', 1, [{ selector: '.archive-scroll', text: ['Distribution'] }], 'software'),
  task(
    'deb',
    1,
    [{ selector: '.archive-scroll', text: ['debian-binary', 'control.tar.gz', 'data.tar.gz'] }],
    'software',
  ),
  task('eml', 3, [
    {
      selector: '[data-preview-module="mail"]',
      text: ['Saturday at the lighthouse', 'Packing list'],
    },
  ]),
  task('ics', 1, [
    { selector: '.calendar-events', text: ['Morning walk', 'Riverside path', 'Picnic'] },
  ]),
  task('vcf', 1, [{ selector: '.contact', text: ['Ada Field'] }]),
  task('mp4', 7, [{ selector: 'video', pixels: 'video' }]),
  task('mov', 3, [{ selector: 'video', pixels: 'video' }]),
  task('wav', 2, [{ selector: 'audio', pixels: 'audio' }]),
  ...['srt', 'ttml', 'dfxp', 'itt', 'lrc'].map((format) =>
    task(
      format,
      format === 'srt' ? 2 : 1,
      [
        {
          selector: '[data-preview-module="subtitles"]',
          text: [format === 'lrc' ? 'Listen as it fades.' : 'A short walk.'],
        },
      ],
      format === 'lrc' ? 'music' : 'film',
    ),
  ),
  task(
    'ipynb',
    1,
    [{ selector: '.notebook', text: ['Materials for the panel.', 'Panel area: 20000'] }],
    'science',
  ),
  ...['ifc', 'ifczip'].map((format) =>
    task(
      format,
      1,
      [
        { selector: '.model-statistics', text: ['IFC4', '10 parts'] },
        { selector: '.model-stage', pixels: 'model' },
        { button: 'Inspect', selector: '.model-inspector', text: ['North wall', 'Canopy'] },
        {
          button: 'North wall #110',
          selector: '.model-part-details',
          text: ['Entry level', 'Cedar', '6200'],
        },
        { button: 'Isolate', selector: '.model-inspector', text: ['Show all'] },
        { button: 'Reset view filters', selector: '.model-inspector', text: ['North wall'] },
      ],
      'architecture',
    ),
  ),
  task(
    'step',
    1,
    [
      { selector: '.model-stage', pixels: 'model' },
      { selector: '.model-dimensions', text: ['mm'] },
      { button: 'Inspect', selector: '.model-part-list', text: ['Part'] },
      { button: 'Section Z', selector: '.model-inspector', text: ['50%'] },
      { button: 'Flip', selector: '.model-stage', pixels: 'model' },
      { button: 'Reset view filters', selector: '.model-inspector', text: ['Part'] },
    ],
    'engineering',
  ),
  task(
    'obj',
    1,
    [
      { selector: '[data-preview-module="model"]', text: ['12 triangles'] },
      { selector: '.model-stage', pixels: 'model' },
    ],
    'engineering',
  ),
];

const name = z.string().regex(/^[a-z0-9][a-z0-9-]{0,80}$/u);
const dimension = z.int().min(1).max(1_000_000);
const checkSchema = z
  .strictObject({
    selector: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[a-zA-Z0-9\s.\[\]="_-]+$/u),
    text: z.array(z.string().trim().min(1).max(1000)).min(1).max(32).optional(),
    button: z
      .enum([
        'Next page',
        'Next chapter',
        'Reading',
        'Sheet',
        'Notes',
        'Next slice',
        'Next layer',
        'Inspect Frames',
        'Next frame',
        'Next note',
        'Inspect',
      ])
      .optional(),
    pixels: z.enum(['image', 'page', 'video', 'audio', 'array', 'plot', 'model']).optional(),
    width: dimension.optional(),
    height: dimension.optional(),
  })
  .refine((value) => !!value.text || !!value.pixels);
export const trialManifest = z.strictObject({
  source: z.string().trim().min(1).max(500),
  weights: z.string().trim().min(1).max(500),
  tasks: z
    .array(
      z
        .strictObject({
          id: name,
          audience: name,
          file: z
            .string()
            .max(250)
            .regex(/^[^.\/\\\x00-\x1f][^\/\\\x00-\x1f]*$/u),
          format: z
            .string()
            .regex(/^[a-z0-9]+(?:[._][a-z0-9]+){0,2}$/u)
            .max(20),
          weight: z.int().min(1).max(1_000_000),
          maxMs: z.int().min(100).max(60_000),
          repetitions: z.int().min(2).max(10),
          restored: z
            .enum([
              'Previous page',
              'Previous chapter',
              'Materials',
              'Previous slice',
              'Previous note',
              'Show Composite',
              'Show Animation',
            ])
            .optional(),
          checks: z.array(checkSchema).min(1).max(16),
        })
        .refine((row) => row.file.toLowerCase().endsWith('.' + row.format)),
    )
    .min(1)
    .max(1000),
});
