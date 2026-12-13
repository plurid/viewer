import { gzipSync } from 'node:zlib';
import { textLanguages } from '../../src/domain/editing/languages';
import { cameraRawSamples, moreCameraRawSamples } from './camera-raw';
import { assetBytes } from './files';
import { documentSamples, sample } from './samples/documents';
import { officeSamples } from './samples/office';
import { buildingSamples } from './samples/buildings';
import { modelSamples } from './samples/models';
import { packageSamples } from './samples/packages';
import { projectSamples } from './samples/project';
import { structuredTextSamples } from './samples/structured-text';
import { packedSamples, containerSamples } from './samples/packed';
import { compressedSamples } from './samples/compressed';
import { nestingSamples } from './samples/nesting';
import { fabricationSamples } from './samples/fabrication';
import { embeddedSamples } from './samples/embedded';
import { inspectionSamples } from './samples/inspection';
import { messageSamples } from './samples/messages';
import { hdfSamples } from './samples/hdf';
import { arraySamples } from './samples/arrays';
import { scanSamples } from './samples/scans';
import { columnarSamples } from './samples/columnar';
import { layeredPoster } from './samples/photoshop';
import { scanPages } from './samples/scan-pages';
import { circuitSamples } from './samples/circuits';
import { musicSamples } from './samples/music';
import { mathSamples } from './samples/math';
import { recordSamples } from './samples/records';
import { textSamples } from './samples/text';
import { postscriptSamples } from './samples/postscript';
import type { RemoteSample, Sample } from './types';
import { officeDrawingSamples, officeLayoutSamples } from './office-layout';
import { fontSamples } from './fonts';
import { audioReferenceSamples } from './audio-references';

export const remoteSamples: RemoteSample[] = [
  ...cameraRawSamples,
  ...moreCameraRawSamples,
  ...officeLayoutSamples,
  ...officeDrawingSamples,
  ...fontSamples,
  ...audioReferenceSamples,
  {
    path: 'previews/messages/Test archive.pst',
    formats: ['pst'],
    preview: 'Open the saved message and review attachment details',
    description: 'Pinned message store from the PST reader’s public test suite.',
    source:
      'https://github.com/HiraokaHyperTools/pst-extractor/tree/e45dec6cee7ba19d2325fe73b93a0fe4612d8c4d/src/__tests__/testdata',
    license: 'MIT © epfromer and kenjiuno',
    url: 'https://raw.githubusercontent.com/HiraokaHyperTools/pst-extractor/e45dec6cee7ba19d2325fe73b93a0fe4612d8c4d/src/__tests__/testdata/alpha-beta-gamma-delta.pst',
    sha256: '5feddaa3c98875b9d128995071b3b299c2861b316543bb45e35c6a6385f8e15f',
    size: 271360,
  },
  {
    path: 'previews/messages/Test folders.ost',
    formats: ['ost'],
    preview: 'Filter stored messages by folder and open their local bodies',
    description: 'Pinned message store from the PST reader’s public test suite.',
    source:
      'https://github.com/HiraokaHyperTools/pst-extractor/tree/e45dec6cee7ba19d2325fe73b93a0fe4612d8c4d/src/__tests__/testdata',
    license: 'MIT © epfromer and kenjiuno',
    url: 'https://raw.githubusercontent.com/HiraokaHyperTools/pst-extractor/e45dec6cee7ba19d2325fe73b93a0fe4612d8c4d/src/__tests__/testdata/pstextractortest@outlook.com.ost',
    sha256: 'daacd8d441428634e103b7c1e37fe1e5909256cc917551667049b5e84dfcf5f0',
    size: 16818176,
  },
  {
    path: 'previews/video/Big Buck Bunny trailer.ogv',
    formats: ['ogv'],
    preview:
      'Theora/Vorbis playback if the Chromium build supports these codecs; otherwise an explicit playback error.',
    description:
      'Unmodified 33-second trailer. Copyright 2008 Blender Foundation / www.bigbuckbunny.org.',
    source: 'https://commons.wikimedia.org/wiki/File:Big_Buck_Bunny_Trailer_400p.ogv',
    license: 'CC-BY-3.0; https://creativecommons.org/licenses/by/3.0/',
    url: 'https://upload.wikimedia.org/wikipedia/commons/b/b3/Big_Buck_Bunny_Trailer_400p.ogv',
    sha256: 'dcbe6f2ea404a52d4b2f6fc91f274874e69be1671a1097eb3dc19f28f7c6e40f',
    size: 4360399,
  },
];

function drawing(): string {
  const entity = (type: string, pairs: (string | number)[]) =>
    ['0', type, ...pairs].join('\n') + '\n';
  const points = [
    [0, 0],
    [200, 0],
    [200, 100],
    [0, 100],
  ];
  const lines = points
    .map(([x, y], index) => {
      const [nextX, nextY] = points[(index + 1) % points.length];
      return entity('LINE', [8, 'CUT', 10, x, 20, y, 11, nextX, 21, nextY]);
    })
    .join('');
  const circles = [30, 170]
    .map((x) => entity('CIRCLE', [8, 'HOLES', 10, x, 20, 50, 40, 8]))
    .join('');
  return (
    '0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1027\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n' +
    lines +
    circles +
    '0\nENDSEC\n0\nEOF\n'
  );
}

export async function localSamples(): Promise<Sample[]> {
  const result: Sample[] = [
    ...arraySamples(),
    ...hdfSamples(),
    ...scanSamples(),
    sample(
      'previews/images/Image study.jxl',
      ['jxl'],
      'JPEG XL study',
      'Lossless JPEG XL transcode of the JPEG study.',
      await assetBytes('study.jxl'),
    ),
    sample(
      'previews/images/Report.tif',
      ['tif'],
      'Scanned report',
      'A two-page scan with portrait and landscape pages.',
      scanPages(),
    ),
    sample(
      'previews/images/Daylight.psd',
      ['psd'],
      'Photoshop layers',
      'A poster with three visible layers and a hidden grid.',
      layeredPoster(),
    ),
    ...columnarSamples(),
    ...circuitSamples(),
    ...musicSamples(),
    ...mathSamples(),
    ...recordSamples(),
    ...textSamples(),
    ...postscriptSamples(),
    ...documentSamples(await assetBytes('study.jpg')),
    ...officeSamples(),
    ...buildingSamples(),
    ...(await modelSamples()),
    ...projectSamples(),
    ...packageSamples(),
    ...structuredTextSamples(),
    ...packedSamples(),
    ...containerSamples(),
    ...compressedSamples(await assetBytes('study-small.png')),
    ...embeddedSamples({
      jpeg: await assetBytes('study.jpg'),
      png: await assetBytes('study.png'),
      thumbnail: await assetBytes('study-small.png'),
    }),
    ...inspectionSamples(),
    ...messageSamples(await assetBytes('study-small.png')),
  ];
  const imageSpecs = [
    ['png', 'png'],
    ['jpg', 'jpg'],
    ['jpeg', 'jpg'],
    ['gif', 'gif'],
    ['webp', 'webp'],
    ['avif', 'avif'],
    ['bmp', 'bmp'],
    ['ico', 'ico'],
    ['tiff', 'tiff'],
    ['heic', 'heic'],
    ['heif', 'heic'],
    ['jp2', 'jp2'],
    ['exr', 'exr'],
    ['tga', 'tga'],
    ['icns', 'icns'],
    ['apng', 'apng'],
    ['jpe', 'jpg'],
    ['jfif', 'jpg'],
    ['pbm', 'pbm'],
    ['pgm', 'pgm'],
    ['ppm', 'ppm'],
    ['pnm', 'ppm'],
    ['ktx', 'ktx'],
    ['astc', 'astc'],
  ];
  const systemImages = new Set([
    ...['tiff', 'heic', 'heif', 'jp2', 'exr', 'tga', 'icns'],
    ...['pbm', 'pgm', 'ppm', 'pnm', 'ktx', 'astc'],
  ]);
  for (const [format, asset] of imageSpecs)
    result.push(
      sample(
        `previews/images/Image study.${format}`,
        [format],
        systemImages.has(format)
          ? 'System-rendered bitmap; OS decoder dependent'
          : 'Image zoom and controls',
        'Synthetic geometric study. Aliases share the same encoding.',
        await assetBytes(`study.${asset}`),
      ),
    );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480">
  <rect width="640" height="480" fill="#192833"/>
  <rect x="52" y="56" width="536" height="368" rx="24" fill="#263c49" stroke="#81b7cf" stroke-width="3"/>
  <path d="M172 322 320 108 468 322Z" fill="#81b7cf"/>
  <circle cx="320" cy="254" r="28" fill="#d7a56b"/>
  <text x="80" y="382" fill="#e2edf2" font-family="sans-serif" font-size="22">VIEWER / VECTOR STUDY</text>
</svg>
`;
  result.push(
    sample(
      'previews/images/Image study.svg',
      ['svg'],
      'Vector image and source',
      'Self-contained SVG; no scripts, fonts or linked assets.',
      svg,
    ),
  );
  result.push(
    sample(
      'previews/images/Image study.svgz',
      ['svgz'],
      'Vector image, expanded before drawing',
      'The same SVG, gzip-compressed.',
      gzipSync(svg),
    ),
  );
  for (const [format, asset] of [
    ...['wav', 'mp3', 'ogg', 'flac', 'm4a', 'aac', 'opus'].map((format) => [format, format]),
    ...[
      ['aiff', 'aiff'],
      ['aif', 'aiff'],
      ['caf', 'caf'],
      ['wma', 'wma'],
      ['mka', 'mka'],
      ['ac3', 'ac3'],
      ['wv', 'wv'],
      ['oga', 'oga'],
      ['au', 'au'],
      ['snd', 'snd'],
      ['mp2', 'mp2'],
      ['mpa', 'mp2'],
    ],
  ])
    result.push(
      sample(
        `previews/audio/Soft tone.${format}`,
        [format],
        'Audio playback; codec dependent, or a compatibility copy',
        'Two-second, low-amplitude 440 Hz tone with fade-in/out.',
        await assetBytes(`tone.${asset}`),
      ),
    );
  for (const [format, asset] of [
    ['mp4', 'mp4'],
    ['mov', 'mov'],
    ['m4v', 'm4v'],
    ['webm', 'webm'],
    ['avi', 'avi'],
    ['mkv', 'mkv'],
    ['mpg', 'mpg'],
    ['mpeg', 'mpg'],
    ['m2ts', 'm2ts'],
    ['wmv', 'wmv'],
    ['asf', 'wmv'],
    ['flv', 'flv'],
    ['3gp', '3gp'],
    ['3g2', '3g2'],
    ['vob', 'vob'],
    ['mxf', 'mxf'],
    ['f4v', 'f4v'],
    ['m2v', 'm2v'],
    ['ts', 'm2t'],
    ['mts', 'm2ts'],
  ])
    result.push(
      sample(
        `previews/video/Motion study.${format}`,
        [format],
        'Video playback; codec dependent',
        'Two-second synthetic motion pattern. MP4/MOV/M4V/F4V/MKV/M2TS contain H.264, as do the TS and MTS transport streams named like TypeScript; WebM holds VP8; the others hold MPEG-4, MPEG-2, WMV or Flash video for a compatibility copy.',
        await assetBytes(`motion.${asset}`),
      ),
    );
  for (const format of ['sqlite', 'sqlite3', 'db3', 'db'])
    result.push(
      sample(
        `previews/data/Library.${format}`,
        [format],
        'Tables and rows, read-only',
        'Two tables, an index and a view; the view is listed, never run.',
        await assetBytes('library.sqlite'),
      ),
    );
  result.push(
    sample(
      'previews/drawings/Panel 200x100 mm.dxf',
      ['dxf'],
      '2D drawing, layers and measurements',
      'Millimeter panel outline on CUT and two holes on HOLES.',
      drawing(),
    ),
  );
  result.push(...nestingSamples());
  result.push(...fabricationSamples());
  const edges = {
    'edge-cases/malformed/Broken.json': '{"materials": [',
    'edge-cases/malformed/Broken.png': 'This intentionally is not a PNG.\n',
    'edge-cases/malformed/Broken.pdf': '%PDF-1.4\ntruncated on purpose\n',
    'edge-cases/malformed/Broken.glb': 'Intentionally invalid GLB.\n',
    'edge-cases/malformed/Broken.zip': 'Intentionally invalid ZIP.\n',
    'edge-cases/empty/Empty.txt': '',
    'edge-cases/names/București 東京 café.txt':
      'Unicode names and UTF-8 content: Știință · 東京 · café.\n',
    'edge-cases/names/--leading-dash.txt': 'Filename arguments must remain literal.\n',
    'edge-cases/names/A long filename with spaces and repeated words for testing truncation and tooltips.txt':
      'Keep the complete filename accessible.\n',
    'scratch/README.md':
      '# Your experiments\n\nCopy samples here before editing, renaming or comparing them.\nThe generator preserves all existing files and does not clean this folder.\n',
    'licenses/README.md': `# Sample provenance

Generated text, diagrams, Office/EPUB/PDF/archive/mesh files and synthetic
image/media content are dedicated to CC0 1.0 by the Viewer playground authors.
The asset regeneration script is versioned with the recipes.

CAD solids come from the installed, lockfile-pinned occt-import-js test suite.
Its LGPL 2.1 notice is included in occt-import-js.txt. Package/source:
https://github.com/kovacsv/occt-import-js

The eight original RAW photographs are CC0 1.0 samples from raw.pixls.us,
mirrored without modification by RevelRaw release v1. Each source, exact byte
size and SHA-256 is pinned in manifest.json. No user photographs are copied.
https://github.com/tellodaniel/revelraw-sample-raw-files
https://creativecommons.org/publicdomain/zero/1.0/

Thirteen further RAW photographs, one for each other camera format, are CC0 1.0
originals downloaded unmodified from raw.pixls.us itself, pinned the same way.

The AMR recording is an AndroidX Media test file (Apache 2.0); the Monkey's
Audio tone is a TagLib test file (LGPL 2.1 or MPL 1.1). Both are unmodified;
manifest.json pins each source and checksum.

Big Buck Bunny trailer: copyright 2008 Blender Foundation | www.bigbuckbunny.org.
Unmodified OGV from Wikimedia Commons, CC BY 3.0. Source and checksum are pinned
in manifest.json. License: https://creativecommons.org/licenses/by/3.0/
`,
  };
  for (const [name, bytes] of Object.entries(edges))
    result.push(
      sample(
        name,
        [],
        name.includes('/malformed/') ? 'Expected bounded error' : 'Text/source',
        'Manual edge-case or scratch sample; excluded from positive format coverage.',
        bytes,
      ),
    );
  return result;
}

export const playgroundReadme = `# Viewer playground

This is a stable, editable manual playground. The recipes and manifest are
versioned in the Viewer repository; these files live beside it.

## Start here

1. Open this folder in Viewer and add it to Favorites.
2. Browse previews by family. Space opens Quick Preview; open a linked plane
   to compare files and keep their source folder visible.
3. Open git/main and run **Open worktree…**. Put main and feature beside each
   other, enable Git status if wanted, and follow a changed file into a diff.
4. Open projects/static-website/index.html. Run **Start local server** on its
   containing folder, open the URL and inspect request logs in the server plane.
5. Open a Journal plane to inspect the activity you generate.
6. Copy reference files into scratch before editing or renaming them.

manifest.json records one entry per sample: format, expected preview, provenance,
license and SHA-256. reports contains an immutable result for each generator run.
previews contains positive samples; edge-cases contains explicitly broken/empty
files and awkward names. A sample's presence does not prove its decoding on this
machine: RAW/extended images depend on macOS, and media depends on Chromium codecs.

## Regenerate safely

Run pnpm playground from the Viewer repository. Initial RAW/video downloads total
about 440 MiB and are bounded and checksum-pinned. Subsequent runs reuse them.
Use pnpm playground --offline to populate only locally bundled/generated samples.
Use --directory /absolute/path to create another playground.

Reruns fill missing reference files and compare existing bytes. They preserve
modified files and write differences to a new report. Git scenarios initialize
only when git does not exist; their working files, commits and indices are never
repaired or reset. No process/server starts, no Viewer preferences change, and
no files or folders are removed by this command.

See git/README.md for the clean, divergent, staged and conflicted work areas.
See licenses/README.md for attribution and source details.
`;

/** Filename variants are tracked separately from extension coverage. */
export const conventionalNames = [
  ...new Set(textLanguages.flatMap((language) => language.names ?? [])),
  'README',
  'LICENSE',
  '.env',
  '.env.local',
  '.gitignore',
].sort();
