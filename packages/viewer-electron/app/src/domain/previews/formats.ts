import { tr } from '@/domain/language/text';
import type { FileEntry } from '@/domain/contracts';
import { bibliographyFormats, bibliographyFile } from './bibliography/formats';
import { officeFormats } from './documents/layout';
import { embeddedExtensions, embeddedFormat } from './documents/embedded';
import { circuitFormats } from './drawings/circuits/formats';
import { modelFormats } from './models/formats';
import { renderedImageFormats } from './images/rendered';
import { fontFormats } from './fonts/formats';
import {
  compressedMember,
  compressedFormats,
  packedFormats,
  tarVariants,
  zipContainers,
} from '@/domain/files/containers';
import { languageExtensions, languageFor } from '@/domain/editing/languages';
import { mailFormats } from './mail/formats';
import { mobiFormats } from './documents/reading-book';
import { webArchiveFormats } from './saved-page';
import { certificateFormats, keyFormats, privateKeyNames } from './keys/certificates';
import { subtitleFormats } from './data/subtitle-sidecars';
import { shortcutFormats } from './data/shortcuts';
import { provisionFormats } from './data/provision';
import { postscriptFormats } from './documents/postscript';

export type BuiltInPreviewKind =
  | 'html'
  | 'office'
  | 'embedded'
  | 'dxf'
  | 'model'
  | 'epub'
  | 'pdf'
  | 'archive'
  | 'compressed'
  | 'font'
  | 'image'
  | 'djvu'
  | 'postscript'
  | 'rendered-image'
  | 'media'
  | 'bibliography'
  | 'math'
  | 'columnar'
  | 'arrays'
  | 'scan'
  | 'music'
  | 'jxl'
  | 'circuit'
  | 'map'
  | 'records'
  | 'dbf'
  | 'notebook'
  | 'cards'
  | 'subtitles'
  | 'mail'
  | 'mobi'
  | 'fictionbook'
  | 'webarchive'
  | 'sqlite'
  | 'certificate'
  | 'shortcut'
  | 'torrent'
  | 'provision'
  | 'text'
  | 'fallback';

export interface FilePreview {
  id: string;
  label: string;
  /** Editing follows the reader that owns the source format. */
  editing?: 'text';
  /** Private-key readers control whether their bytes may be displayed. */
  hex?: 'own';
  formats: readonly string[];
  detect(entry: FileEntry): number;
}

const extension = (formats: readonly string[]) => (entry: FileEntry) =>
  formats.includes(entry.extension) ? 100 : 0;
/** A dotfile is named by its format: `.env` and `.gitignore` have no extension, `.env.local` has `local`. */
const dotfileFormat = ({ name, extension }: FileEntry) =>
  name.startsWith('.env.')
    ? 'env'
    : name.startsWith('.') && !extension
      ? name.slice(1).toLowerCase()
      : '';
const textFormats = [
  'txt',
  'md',
  'markdown',
  'mdx',
  'json',
  'jsonc',
  'json5',
  'csv',
  'tsv',
  'log',
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'css',
  'scss',
  'html',
  'xml',
  'svg',
  'yaml',
  'yml',
  'toml',
  'ini',
  'conf',
  'py',
  'rs',
  'go',
  'java',
  'c',
  'h',
  'cpp',
  'hpp',
  'swift',
  'kt',
  'sh',
  'bash',
  'zsh',
  'sql',
  'graphql',
  'vue',
  'svelte',
  'rb',
  'php',
  'tex',
  'env',
  'gitignore',
  'dockerfile',
  // and every language the highlighting table names (rs, lua, diff, ...)
  ...languageExtensions,
].filter((format, index, all) => all.indexOf(format) === index);
/** Media Chromium cannot play, shown through a complete compatibility copy the bundled FFmpeg
 * makes; some have no audio or video MIME type. */
const convertedMedia = [
  'avi',
  'mkv',
  'mpg',
  'mpeg',
  'm2ts',
  'wmv',
  'asf',
  'flv',
  '3gp',
  '3g2',
  'vob',
  'mxf',
  'wma',
  'aif',
  'aiff',
  'caf',
  'mka',
  'ac3',
  'wv',
  'amr',
  'ape',
  'au',
  'snd',
  'm2v',
  'mp2',
  'mpa',
];
const recordFormats = ['jsonl', 'ndjson', 'jsonlines', 'har', 'qif', 'ofx', 'qfx', 'qbo', 'ubl'];
const mathFormats = ['tex', 'latex', 'ltx', 'mml', 'mathml'];
const columnarFormats = ['parquet', 'pq', 'arrow', 'arrows', 'feather'];
const arraysFormats = ['npy', 'npz', 'fits', 'fts', 'nc', 'netcdf', 'nc4', 'h5', 'hdf5', 'mat'];
const scanFormats = ['dcm', 'dicom', 'nii', 'nii.gz'];
const musicFormats = ['mid', 'midi', 'musicxml', 'mxl'];
const jxlFormats = ['jxl'];
const mapFormats = ['geojson', 'topojson', 'gpx', 'kml'];
const cardFormats = ['ics', 'ical', 'vcf', 'vcard'];
/** Ahead of the text module, which claims some of these by their text MIME type. */
const documentExtension = (formats: readonly string[]) => (entry: FileEntry) =>
  formats.includes(entry.extension.toLowerCase()) ? 110 : 0;
/** Images Chromium decodes itself: JFIF and JPE are JPEG; APNG is an animated PNG. */
const browserImages = [
  'png',
  'apng',
  'jpg',
  'jpeg',
  'jpe',
  'jfif',
  'gif',
  'webp',
  'avif',
  'bmp',
  'ico',
  'svg',
];
export const filePreviewModules: (FilePreview & { id: BuiltInPreviewKind })[] = [
  {
    id: 'html',
    editing: 'text',
    label: tr('HTML document'),
    formats: ['html', 'htm', 'xhtml'],
    detect: (entry) => (['html', 'htm', 'xhtml'].includes(entry.extension.toLowerCase()) ? 110 : 0),
  },
  {
    id: 'office',
    label: tr('Office document'),
    formats: officeFormats,
    detect: extension(officeFormats),
  },
  {
    id: 'embedded',
    label: tr('Saved preview'),
    formats: embeddedExtensions,
    // ahead of other readers of these names: a `.key` file that is not an archive, such as a
    // PEM or DER private key, is handed on to the preview it would otherwise have
    detect: (entry) => (embeddedFormat(entry.extension) ? 110 : 0),
  },
  {
    id: 'dxf',
    label: tr('DXF drawing'),
    formats: ['dxf'],
    detect: extension(['dxf']),
  },
  {
    id: 'model',
    label: '3D model',
    formats: modelFormats,
    detect: extension(modelFormats),
  },
  {
    id: 'epub',
    label: tr('EPUB book'),
    formats: ['epub'],
    detect: extension(['epub']),
  },
  {
    id: 'pdf',
    label: tr('PDF document'),
    formats: ['pdf'],
    detect: extension(['pdf']),
  },
  {
    id: 'archive',
    label: tr('Archive'),
    formats: ['zip', 'tar', 'tar.gz', 'tgz', ...tarVariants, ...packedFormats, ...zipContainers],
    // by the extension too: a file shown as the archive its bytes say keeps its own name
    detect: (entry) =>
      entry.directory
        ? 0
        : /\.(zip|tar|tar\.gz|tgz)$/i.test(entry.name) ||
            tarVariants.some((suffix) => entry.name.toLowerCase().endsWith('.' + suffix)) ||
            ['zip', 'tar', 'tgz', ...packedFormats, ...zipContainers].includes(
              entry.extension.toLowerCase(),
            )
          ? 100
          : 0,
  },
  {
    id: 'compressed',
    label: tr('Compressed file'),
    formats: compressedFormats,
    detect: (entry) => (compressedMember(entry.name) ? 100 : 0),
  },
  {
    id: 'font',
    label: tr('Font'),
    formats: fontFormats,
    detect: extension(fontFormats),
  },
  {
    id: 'image',
    label: tr('Image'),
    formats: browserImages,
    detect: extension(browserImages),
  },
  {
    id: 'djvu',
    label: tr('DjVu document'),
    formats: ['djvu', 'djv'],
    detect: extension(['djvu', 'djv']),
  },
  {
    id: 'postscript',
    label: tr('PostScript / EPS / Illustrator'),
    formats: postscriptFormats,
    detect: (entry) => (entry.directory ? 0 : documentExtension(postscriptFormats)(entry)),
  },
  {
    id: 'rendered-image',
    label: tr('Image'),
    formats: renderedImageFormats,
    detect: extension(renderedImageFormats),
  },
  {
    id: 'media',
    label: tr('Audio / video'),
    formats: [
      'mp4',
      'webm',
      'mov',
      'm4v',
      'ogv',
      'mp3',
      'wav',
      'ogg',
      'flac',
      'm4a',
      'aac',
      'opus',
      'oga',
      'f4v',
      ...convertedMedia,
    ],
    detect: (entry) =>
      /^(audio|video)\//.test(entry.mime) || convertedMedia.includes(entry.extension) ? 90 : 0,
  },
  {
    id: 'bibliography',
    editing: 'text',
    label: tr('Bibliography'),
    formats: bibliographyFormats,
    detect: (entry) => (bibliographyFile(entry) ? 110 : 0),
  },
  {
    id: 'records',
    label: tr('Data records'),
    editing: 'text',
    formats: recordFormats,
    detect: documentExtension(recordFormats),
  },
  { id: 'dbf', label: 'dBASE table', formats: ['dbf'], detect: documentExtension(['dbf']) },
  {
    id: 'math',
    label: tr('Mathematical notation'),
    editing: 'text',
    formats: mathFormats,
    detect: documentExtension(mathFormats),
  },
  {
    id: 'columnar',
    label: tr('Columnar dataset'),
    formats: columnarFormats,
    detect: documentExtension(columnarFormats),
  },
  {
    id: 'arrays',
    label: tr('Scientific array'),
    formats: arraysFormats,
    detect: documentExtension(arraysFormats),
  },
  {
    id: 'scan',
    label: tr('Medical image'),
    formats: scanFormats,
    detect: (entry) =>
      /\.nii\.gz$/i.test(entry.name) ? 115 : documentExtension(scanFormats)(entry),
  },
  {
    id: 'music',
    label: tr('Musical score'),
    formats: musicFormats,
    detect: documentExtension(musicFormats),
  },
  {
    id: 'jxl',
    label: tr('JPEG XL image'),
    formats: jxlFormats,
    detect: documentExtension(jxlFormats),
  },
  {
    id: 'circuit',
    label: tr('Circuit drawing'),
    editing: 'text',
    formats: circuitFormats,
    detect: documentExtension(circuitFormats),
  },
  {
    id: 'map',
    label: tr('Map'),
    editing: 'text',
    formats: mapFormats,
    detect: documentExtension(mapFormats),
  },
  {
    id: 'notebook',
    editing: 'text',
    label: tr('Jupyter notebook'),
    formats: ['ipynb'],
    detect: documentExtension(['ipynb']),
  },
  {
    id: 'cards',
    editing: 'text',
    label: tr('Calendar / contacts'),
    formats: cardFormats,
    detect: documentExtension(cardFormats),
  },
  {
    id: 'subtitles',
    editing: 'text',
    label: tr('Subtitles'),
    formats: subtitleFormats,
    detect: documentExtension(subtitleFormats),
  },
  {
    id: 'mail',
    label: tr('Email'),
    formats: mailFormats,
    // a folder Mail exported, `Inbox.mbox`, is browsed: it is no mailbox file
    detect: (entry) => (entry.directory ? 0 : documentExtension(mailFormats)(entry)),
  },
  {
    id: 'mobi',
    label: tr('Kindle and Mobipocket book'),
    formats: mobiFormats,
    detect: (entry) => (entry.directory ? 0 : documentExtension(mobiFormats)(entry)),
  },
  {
    id: 'fictionbook',
    label: tr('FictionBook'),
    formats: ['fb2'],
    detect: documentExtension(['fb2']),
  },
  {
    id: 'webarchive',
    label: tr('Web archive'),
    formats: webArchiveFormats,
    detect: (entry) => (entry.directory ? 0 : documentExtension(webArchiveFormats)(entry)),
  },
  {
    id: 'sqlite',
    label: tr('SQLite database'),
    formats: ['sqlite', 'sqlite3', 'db3', 'db'],
    // a .db file is only a hint: the reader checks the header, and other files keep the text view
    detect: (entry) =>
      ['sqlite', 'sqlite3', 'db3'].includes(entry.extension)
        ? 100
        : entry.extension === 'db'
          ? 60
          : 0,
  },
  {
    id: 'certificate',
    label: tr('Certificate or key'),
    formats: [...certificateFormats, ...keyFormats],
    hex: 'own',
    // ahead of Office, which reads `.pub` as Publisher: a file that is not PEM, armor or DER is
    // handed on to the preview it would otherwise have
    detect: (entry) =>
      !entry.directory &&
      ([...certificateFormats, ...keyFormats].some((format) => format === entry.extension) ||
        privateKeyNames.some((name) => name === entry.name))
        ? 105
        : 0,
  },
  {
    id: 'shortcut',
    label: tr('Internet shortcut'),
    formats: shortcutFormats,
    detect: (entry) => (entry.directory ? 0 : documentExtension(shortcutFormats)(entry)),
  },
  {
    id: 'torrent',
    label: tr('Torrent'),
    formats: ['torrent'],
    detect: documentExtension(['torrent']),
  },
  {
    id: 'provision',
    label: tr('Provisioning profile'),
    formats: provisionFormats,
    detect: documentExtension(provisionFormats),
  },
  {
    id: 'text',
    editing: 'text',
    label: tr('Text / code / data'),
    formats: textFormats,
    detect: (entry) =>
      textFormats.includes(entry.extension) ||
      textFormats.includes(dotfileFormat(entry)) ||
      ['LICENSE', 'README', 'Dockerfile', 'Makefile'].includes(entry.name) ||
      !!languageFor(entry)
        ? 100
        : entry.mime.startsWith('text/')
          ? 80
          : 0,
  },
  {
    id: 'fallback',
    label: tr('File information'),
    formats: [],
    detect: () => 1,
  },
];

export function chooseFilePreview<T extends FilePreview>(
  entry: FileEntry,
  modules: readonly T[],
): T {
  const match = modules
    .map((module) => ({ module, score: module.detect(entry) }))
    .sort((a, b) => b.score - a.score)[0];
  if (!match || match.score <= 0)
    throw new Error('A preview registry must include a fallback module.');
  return match.module;
}

/** Signature probes share the renderer's readers so a known kind always keeps its own preview. */
export const hasFilePreview = (entry: FileEntry) =>
  chooseFilePreview(entry, filePreviewModules).id !== 'fallback';
