import { tr } from '@/domain/language/text';
import type { PreviewBytes } from '@/domain/previews/data/bytes';
import { check, dimensions, grid, limit, type GridSeries, type Scalar } from './grid';

const block = 2880;
const bitpix: Record<number, Scalar> = {
  8: 'u1',
  16: 'i2',
  32: 'i4',
  64: 'i8',
  [-32]: 'f4',
  [-64]: 'f8',
};
const decoder = new TextDecoder('ascii');

function cardValue(raw: string) {
  const text = raw.trim();
  return text.startsWith("'") ? text.slice(1).split("'")[0]!.trim() : text.split('/')[0]!.trim();
}

/** FITS stores rows in big endian order and pads each header and data unit separately. */
export async function fits(source: PreviewBytes): Promise<GridSeries[]> {
  let at = 0,
    headers = 0,
    blocks = 0;
  const series: GridSeries[] = [];
  while (at < source.size) {
    limit(++headers <= 128);
    const fields = new Map<string, string>();
    let ended = false;
    while (!ended) {
      limit(++blocks <= 512);
      const lines = decoder.decode(await source.read(at, block));
      at += block;
      for (let i = 0; i < block; i += 80) {
        const key = lines.slice(i, i + 8).trim();
        if (key === 'END') {
          ended = true;
          break;
        }
        if (lines[i + 8] === '=') fields.set(key, cardValue(lines.slice(i + 10, i + 80)));
      }
    }
    const number = (key: string, fallback?: number) => {
      const value = fields.get(key);
      const n = value === undefined ? fallback : Number(value.replace(/[Dd]/, 'e'));
      check(n !== undefined && Number.isFinite(n));
      return n;
    };
    if (headers === 1) check(fields.get('SIMPLE') === 'T');
    const axes = number('NAXIS'),
      type = bitpix[number('BITPIX')];
    check(
      Number.isInteger(axes) && axes >= 0 && axes <= 32 && type && fields.get('GROUPS') !== 'T',
    );
    const shape = Array.from({ length: axes }, (_, i) => number('NAXIS' + (i + 1)));
    const count = axes ? dimensions(shape) : 0;
    const extra = number('PCOUNT', 0),
      groups = number('GCOUNT', 1);
    check(Number.isSafeInteger(extra) && extra >= 0 && Number.isSafeInteger(groups) && groups >= 1);
    const dataLength = (count + extra) * groups * Number(type[1]);
    check(Number.isSafeInteger(dataLength) && dataLength <= source.size - at);
    if (count && (headers === 1 || fields.get('XTENSION') === 'IMAGE')) {
      check(!extra && groups === 1);
      series.push(
        grid(source, {
          label:
            fields.get('EXTNAME') ||
            (headers === 1 ? tr('Primary image') : tr('Image {headers}', { headers })),
          format: 'FITS',
          type,
          little: false,
          start: at,
          width: shape[0]!,
          height: shape[1] ?? 1,
          shape,
          units: fields.get('BUNIT'),
          slope: number('BSCALE', 1),
          intercept: number('BZERO', 0),
          blank: type[0] !== 'f' && fields.has('BLANK') ? number('BLANK') : undefined,
        }),
      );
    }
    at += Math.ceil(dataLength / block) * block;
  }
  check(series.length);
  return series;
}
