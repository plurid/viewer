import { tr } from '@/domain/language/text';
import type { FileEntry } from '@/domain/contracts';
import { gzipLimits, packedFormats, tarVariants, zipContainers } from '@/domain/files/containers';
import { previewTextLimit } from '@/domain/files/read-limits';
import { embeddedPackage } from './documents/embedded';
import { chooseFilePreview, filePreviewModules } from './formats';
import { outlookStoreFormats } from './mail/formats';
import { cameraRawFormats } from './images/rendered';
import {
  buildingFormats,
  cadConversionBytes,
  cadFormats,
  selfContainedModelFormats,
} from './models/formats';

export const previewLevels = {
  reader: tr('Reader available'),
  picture: tr('Saved picture'),
  limited: tr('Limited preview'),
  source: tr('Text or code'),
  unknown: tr('Check contents'),
  unavailable: tr('Unavailable'),
} as const;
export type PreviewLevel = keyof typeof previewLevels;
export interface CompatibilityRow {
  file: FileEntry;
  level: PreviewLevel;
  detail: string;
}
const structured = new Set(['json', 'json5', 'jsonc', 'xml', 'yaml', 'yml', 'plist']);
const documentText = new Set(['md', 'markdown', 'mdx', 'csv', 'tsv']);

function classify(file: FileEntry): CompatibilityRow {
  const row = (level: PreviewLevel, detail: string) => ({ level, detail, file });
  const { extension: ext, size } = file;
  if (file.error) return row('unavailable', 'Viewer could not read this entry.');
  const reader = chooseFilePreview(file, filePreviewModules);
  switch (reader.id) {
    case 'fallback':
      return row('unknown', 'Check the signature, readable text or bytes in the preview.');
    case 'embedded':
      if (ext === 'xps' || ext === 'oxps')
        return row(
          'limited',
          'Fixed pages with approximate fonts and a subset of drawing effects.',
        );
      if (ext === 'pages' || ext === 'numbers')
        return row('picture', 'Shows a saved PDF or picture if the document includes one.');
      return row(
        'picture',
        ext === 'key'
          ? 'Saved PDF, presentation picture or key information, depending on contents.'
          : 'Shows a picture only when the document contains one.',
      );
    case 'postscript':
      return row(
        'limited',
        ext === 'ai'
          ? 'PDF-compatible artwork or PostScript information.'
          : 'Source and embedded pictures. Page rendering needs Ghostscript.',
      );
    case 'rendered-image':
      if (ext === 'tif' || ext === 'tiff')
        return row(
          'limited',
          'Individual scan pages. Resolution and compression support depend on the decoder.',
        );
      if (ext === 'psd')
        return row(
          'limited',
          'Saved composite and individual pixel layers in supported RGB and grayscale files.',
        );
      if (cameraRawFormats.includes(ext))
        return row('limited', 'RAW rendition depends on the camera and encoding.');
      return row('limited', 'Rendered still image. Check resolution and additional pages.');
    case 'media':
      return row('limited', 'Playback depends on codecs and the size of any compatibility copy.');
    case 'model':
      if (buildingFormats.includes(ext))
        return size > cadConversionBytes
          ? row('unavailable', 'Exceeds the 64 MB IFC conversion limit.')
          : row(
              'limited',
              'Solid geometry, hierarchy and selected properties. One model per IFCZIP.',
            );
      if (cadFormats.includes(ext))
        return size > cadConversionBytes
          ? row('unavailable', 'Exceeds the 64 MB CAD conversion limit.')
          : row('limited', 'Converted geometry and measurements.');
      if (selfContainedModelFormats.includes(ext))
        return row('limited', 'External materials and textures stay unloaded.');
      break;
    case 'office':
      if (size > 64_000_000) return row('limited', 'Exceeds the 64 MB page layout limit.');
      break;
    case 'dbf':
      return row('limited', 'dBASE III and IV records. External memo and index files stay closed.');
    case 'records':
      if (size > previewTextLimit) return row('limited', 'Large files open as a source excerpt.');
      return row('limited', 'Recognized records in a filterable table with the original source.');
    case 'math':
      return row(
        'limited',
        'Equations and source. Typesetting covers common TeX and presentation MathML.',
      );
    case 'columnar':
      return row(
        'limited',
        'Data and schema for supported Parquet and Arrow IPC datasets, including Feather v2. Large results are sampled.',
      );
    case 'arrays':
      return row(
        'limited',
        'Numeric slices of NumPy, FITS, NetCDF, HDF5 and MATLAB data with ranges and missing values.',
      );
    case 'scan':
      return row(
        'limited',
        'Reference view of native uncompressed grayscale DICOM or single-file NIfTI. Pixels may contain identifiers.',
      );
    case 'music':
      return row(
        'limited',
        'Pitched notes and synthesized playback. Instrument sounds and printed notation can differ.',
      );
    case 'jxl':
      return row(
        'limited',
        'Still image up to 24 megapixels. The display copy is limited to 4,096 pixels on the long side.',
      );
    case 'circuit':
      return row(
        'limited',
        'KiCad geometry, Gerber layers or text drill data. Check drawing limitations and the source before use.',
      );
    case 'map':
      return row(
        'limited',
        'Offline points, routes and polygons in longitude and latitude. External links stay unloaded.',
      );
    case 'text':
      if (size > previewTextLimit)
        return row('limited', 'The text preview may show only the beginning.');
      if (structured.has(ext)) return row('reader', 'Searchable tree and source.');
      if (documentText.has(ext))
        return row(
          'reader',
          ext === 'csv' || ext === 'tsv' ? 'Filterable table.' : 'Rendered Markdown and source.',
        );

      if (ext === 'ts' || ext === 'mts')
        return row('limited', 'The first bytes distinguish video from TypeScript.');
      return row('source', 'Text preview with syntax colors for recognized languages.');
    case 'archive':
      if (
        packedFormats.includes(ext) ||
        tarVariants.some((suffix) => file.name.toLowerCase().endsWith('.' + suffix))
      )
        return row(
          'limited',
          'Browse and preview readable members without extracting the archive.',
        );
      if (zipContainers.includes(ext)) return row('limited', 'Browse the package as an archive.');
      break;
    case 'compressed':
      if (size > gzipLimits.compressed)
        return row('unavailable', 'Exceeds the compressed preview limit.');
      return row('limited', 'One compressed member, subject to expansion limits.');
    case 'dxf':
      return row('limited', 'Supported entities in an ASCII drawing.');
    case 'mobi':
      return size > 64_000_000
        ? row('unavailable', 'Exceeds the 64 MB book limit.')
        : row(
            'limited',
            'Unprotected Mobipocket and KF8 books with plain or PalmDOC-compressed text.',
          );
    case 'mail':
      if (outlookStoreFormats.includes(ext))
        return row(
          'limited',
          'Stored items only. Protected archives and linked files stay closed.',
        );
      if (ext !== 'mbox' && size > 64_000_000)
        return row('unavailable', 'Exceeds the 64 MB message limit.');
      break;
    case 'bibliography':
    case 'cards':
    case 'certificate':
    case 'djvu':
    case 'epub':
    case 'fictionbook':
    case 'font':
    case 'html':
    case 'image':
    case 'notebook':
    case 'pdf':
    case 'provision':
    case 'shortcut':
    case 'subtitles':
    case 'torrent':
    case 'webarchive':
      break;
    case 'sqlite':
      if (ext === 'db') return row('limited', 'Only SQLite databases show tables.');
      break;
  }
  return row('reader', reader.label);
}

export function compatibilityReport(files: readonly FileEntry[]) {
  const seen = new Set<string>(),
    rows: CompatibilityRow[] = [];
  let skipped = 0;
  const counts: Record<PreviewLevel, number> = {
    reader: 0,
    picture: 0,
    limited: 0,
    source: 0,
    unknown: 0,
    unavailable: 0,
  };
  for (const file of files) {
    if (seen.has(file.path)) continue;
    seen.add(file.path);
    if (
      !file.error &&
      file.kind !== 'file' &&
      !(file.kind === 'directory' && embeddedPackage(file))
    ) {
      skipped++;
      continue;
    }
    const result = classify(file);
    counts[result.level]++;
    rows.push(result);
  }
  return {
    rows,
    total: rows.length,
    skipped,
    counts,
    summary: [
      'Preview compatibility estimate by name, type and size',
      ...Object.entries(previewLevels).map(
        ([key, label]) => label + ' ' + counts[key as PreviewLevel],
      ),
      'Skipped ' + skipped,
    ].join('\n'),
  };
}
