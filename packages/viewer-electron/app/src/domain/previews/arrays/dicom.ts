import { tr } from '@/domain/language/text';
import { ReaderRefusal } from '@/domain/previews/reader-problem';
import { asView, type PreviewBytes } from '@/domain/previews/data/bytes';
import { check, grid, limit, type GridSeries } from './grid';

const longVR = new Set([
  'OB',
  'OD',
  'OF',
  'OL',
  'OV',
  'OW',
  'SQ',
  'SV',
  'UC',
  'UN',
  'UR',
  'UT',
  'UV',
]);
const numeric = new Set([2, 16, 17, 256, 257, 258, 259]);
const standard = '1.2.840.10008.1.2';
function unsupported(): never {
  throw new ReaderRefusal(
    'This scan needs an uncompressed grayscale DICOM file or a single-file NIfTI volume.',
  );
}

/** Only image layout and scaling fields leave the parser. Identifiers, notes and private tags are skipped. */
export async function dicom(source: PreviewBytes): Promise<GridSeries[]> {
  const bytes = await source.read(0, Math.min(source.size, 2 * 1024 * 1024));
  const view = asView(bytes);
  check(String.fromCharCode(...bytes.subarray(128, 132)) === 'DICM');
  const fields = new Map<number, number>();
  const text = (at: number, length: number) => {
    check(length <= 128);
    return String.fromCharCode(...bytes.subarray(at, at + length))
      .replace(/\0+$/, '')
      .trim();
  };
  let position = 132,
    syntax = '',
    photo = '',
    elements = 0;
  while (position + 8 <= bytes.length) {
    limit(++elements <= 32768);
    const meta = view.getUint16(position, true) === 2;
    if (!meta && !syntax) unsupported();
    const little = meta || syntax !== standard + '.2';
    const explicit = meta || syntax !== standard;
    const group = view.getUint16(position, little),
      tag = view.getUint16(position + 2, little);
    const wide = explicit && longVR.has(text(position + 4, 2));
    const length =
      explicit && !wide
        ? view.getUint16(position + 6, little)
        : view.getUint32(position + (wide ? 8 : 4), little);
    position += wide ? 12 : 8;
    if (length === 0xffffffff) unsupported();
    check(length % 2 === 0 && length <= source.size - position);
    if (group === 0x7fe0 && tag === 16) {
      const width = fields.get(17)!,
        height = fields.get(16)!,
        frames = fields.get(8) ?? 1;
      const allocated = fields.get(256)!,
        stored = fields.get(257)!,
        repr = fields.get(259);
      if (
        fields.get(2) !== 1 ||
        !['MONOCHROME1', 'MONOCHROME2'].includes(photo) ||
        ![8, 16].includes(allocated)
      )
        unsupported();
      check(
        stored > 0 &&
          stored <= allocated &&
          fields.get(258) === stored - 1 &&
          (repr === 0 || repr === 1),
      );
      const size = (width * height * frames * allocated) / 8;
      check(length === size + (size % 2));
      return [
        grid(source, {
          label: tr('Image'),
          format: 'DICOM',
          shape: [width, height, frames],
          width,
          height,
          start: position,
          little,
          type: allocated === 8 ? 'u1' : 'u2',
          bits: { signed: repr === 1, width: stored },
          inverted: photo === 'MONOCHROME1',
          medical: true,
          slope: fields.get(4179),
          intercept: fields.get(4178),
        }),
      ];
    }
    limit(position + length <= bytes.length);
    if (group === 2 && tag === 16) {
      syntax = text(position, length);
      if (![standard, standard + '.1', standard + '.2'].includes(syntax)) unsupported();
    } else if (group === 40) {
      if (numeric.has(tag)) {
        check(length === 2);
        fields.set(tag, view.getUint16(position, little));
      } else if (tag === 4) photo = text(position, length);
      else if (tag === 8 || tag === 4178 || tag === 4179) {
        const repr = text(position, length);
        check(repr && Number.isFinite(Number(repr)));
        fields.set(tag, Number(repr));
      }
    }
    position += length;
  }
  unsupported();
}
