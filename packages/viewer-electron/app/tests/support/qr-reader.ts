/**
 * Reads a QR code's modules back into its codewords and content, for tests. It is written from
 * the standard's tables, apart from the encoder, and corrects no errors: every block must divide
 * evenly by its Reed-Solomon generator.
 */

/** Centers of the alignment patterns, by version (ISO/IEC 18004, Annex E). */
const alignmentTable: readonly (readonly number[])[] = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
  [6, 26, 48, 70],
  [6, 26, 50, 74],
  [6, 30, 54, 78],
  [6, 30, 56, 82],
  [6, 30, 58, 86],
  [6, 34, 62, 90],
  [6, 28, 50, 72, 94],
  [6, 26, 50, 74, 98],
  [6, 30, 54, 78, 102],
  [6, 28, 54, 80, 106],
  [6, 32, 58, 84, 110],
  [6, 30, 58, 86, 114],
  [6, 34, 62, 90, 118],
  [6, 26, 50, 74, 98, 122],
  [6, 30, 54, 78, 102, 126],
  [6, 26, 52, 78, 104, 130],
  [6, 30, 56, 82, 108, 134],
  [6, 34, 60, 86, 112, 138],
  [6, 30, 58, 86, 114, 142],
  [6, 34, 62, 90, 118, 146],
  [6, 30, 54, 78, 102, 126, 150],
  [6, 24, 50, 76, 102, 128, 154],
  [6, 28, 54, 80, 106, 132, 158],
  [6, 32, 58, 84, 110, 136, 162],
  [6, 26, 54, 82, 110, 138, 166],
  [6, 30, 58, 86, 114, 142, 170],
];
export type ReadCorrection = 'low' | 'medium' | 'quartile' | 'high';
export interface ReadQR {
  version: number;
  correction: ReadCorrection;
  mask: number;
  mode: 'numeric' | 'alphanumeric' | 'bytes';
  /** The content: digits and alphanumeric characters as ASCII, bytes as they are. */
  bytes: Uint8Array;
  /** Every codeword in reading order, data then correction, still interleaved. */
  codewords: Uint8Array;
  /** The data codewords in order, padding included. */
  data: Uint8Array;
  /** How many blocks the codewords are split into, as the codewords themselves show. */
  blocks: number;
  /** Correction codewords in each block. */
  correctionPerBlock: number;
}

const masks: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];
const levels: readonly ReadCorrection[] = ['medium', 'low', 'high', 'quartile'];
const alphanumeric = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

function bch(value: number, width: number, polynomial: number, degree: number): number {
  let rest = value << degree;
  for (let bit = width + degree - 1; bit >= degree; bit--)
    if ((rest >>> bit) & 1) rest ^= polynomial << (bit - degree);
  return rest;
}

/** Which modules hold no data: finders with their separators and format areas, timing lines,
 * alignment patterns, the dark module and the version areas. */
function fixedModules(version: number, size: number): Uint8Array {
  const fixed = new Uint8Array(size * size);
  const fill = (left: number, top: number, width: number, height: number) => {
    for (let y = top; y < top + height; y++)
      for (let x = left; x < left + width; x++) fixed[y * size + x] = 1;
  };
  fill(0, 0, 9, 9);
  fill(size - 8, 0, 8, 9);
  fill(0, size - 8, 9, 8);
  fill(6, 0, 1, size);
  fill(0, 6, size, 1);
  const centers = alignmentTable[version]!;
  const last = centers.length - 1;
  centers.forEach((x, column) =>
    centers.forEach((y, row) => {
      const finder =
        (column === 0 && row === 0) ||
        (column === 0 && row === last) ||
        (column === last && row === 0);
      if (!finder) fill(x - 2, y - 2, 5, 5);
    }),
  );
  if (version >= 7) {
    fill(size - 11, 0, 3, 6);
    fill(0, size - 11, 6, 3);
  }
  return fixed;
}

const exponents = new Uint8Array(512);
const logarithms = new Uint8Array(256);
for (let power = 0, value = 1; power < 255; power++) {
  exponents[power] = value;
  exponents[power + 255] = value;
  logarithms[value] = power;
  value <<= 1;
  if (value & 0x100) value ^= 0x11d;
}
const times = (a: number, b: number) => (a && b ? exponents[logarithms[a]! + logarithms[b]!]! : 0);

/** A block is whole when it has every root of its generator: α^0 to α^(correction - 1). */
function wholeBlock(block: Uint8Array, correction: number): boolean {
  for (let root = 0; root < correction; root++) {
    let sum = 0;
    for (const codeword of block) sum = times(sum, exponents[root]!) ^ codeword;
    if (sum) return false;
  }
  return true;
}

/**
 * Correction codewords per block and the number of blocks, found from the codewords themselves so
 * the reader shares no table with the encoder: the structure under which every block is whole.
 * Several can be: a block is also whole when read as having fewer correction codewords, and two
 * interleaved blocks read as one with half as many. The real one corrects the most.
 */
function blocksFor(codewords: Uint8Array): [number, number] {
  let best: [number, number] | undefined;
  for (let blocks = 1; blocks <= 81; blocks++)
    for (let each = 30; each >= 7; each--) {
      if ((each + 1) * blocks > codewords.length) continue;
      if (best && each * blocks <= best[0] * best[1]) continue;
      const parts = deinterleave(codewords, each, blocks);
      if (parts.every((part) => wholeBlock(part, each))) best = [each, blocks];
    }
  if (!best) throw new Error('No block structure makes every block whole.');
  return best;
}

function deinterleave(codewords: Uint8Array, correction: number, blocks: number): Uint8Array[] {
  const total = codewords.length;
  const shortBlocks = blocks - (total % blocks);
  const shortData = Math.floor(total / blocks) - correction;
  const parts = Array.from(
    { length: blocks },
    (_unused, block) => new Uint8Array(shortData + (block < shortBlocks ? 0 : 1) + correction),
  );
  let read = 0;
  for (let index = 0; index <= shortData; index++)
    parts.forEach((part, block) => {
      if (index < shortData || block >= shortBlocks) part[index] = codewords[read++]!;
    });
  for (let index = 0; index < correction; index++)
    parts.forEach((part) => {
      part[part.length - correction + index] = codewords[read++]!;
    });
  return parts;
}

export function readQR(modules: Uint8Array, size: number): ReadQR {
  const version = (size - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version > 40 || modules.length !== size * size)
    throw new Error('Not a QR code size.');
  const at = (x: number, y: number) => modules[y * size + x]!;
  // the format information beside the top-left finder, least significant bit first
  const places: [number, number][] = [];
  for (let index = 0; index <= 5; index++) places.push([8, index]);
  places.push([8, 7], [8, 8], [7, 8]);
  for (let index = 9; index < 15; index++) places.push([14 - index, 8]);
  let format = 0;
  places.forEach(([x, y], index) => {
    format |= at(x, y) << index;
  });
  const second: [number, number][] = [];
  for (let index = 0; index < 8; index++) second.push([size - 1 - index, 8]);
  for (let index = 8; index < 15; index++) second.push([8, size - 15 + index]);
  let copy = 0;
  second.forEach(([x, y], index) => {
    copy |= at(x, y) << index;
  });
  if (copy !== format) throw new Error('The two copies of the format information differ.');
  if (!at(8, size - 8)) throw new Error('The dark module is light.');
  format ^= 0x5412;
  if (bch(format >>> 10, 5, 0x537, 10) !== (format & 0x3ff))
    throw new Error('The format information fails its check.');
  const correction = levels[format >>> 13]!;
  const mask = (format >>> 10) & 7;
  if (version >= 7) {
    let stored = 0;
    for (let index = 0; index < 18; index++)
      stored |= at(size - 11 + (index % 3), Math.floor(index / 3)) << index;
    let mirrored = 0;
    for (let index = 0; index < 18; index++)
      mirrored |= at(Math.floor(index / 3), size - 11 + (index % 3)) << index;
    if (stored !== mirrored) throw new Error('The two copies of the version information differ.');
    if (stored >>> 12 !== version || bch(version, 6, 0x1f25, 12) !== (stored & 0xfff))
      throw new Error('The version information fails its check.');
  }
  for (let index = 8; index < size - 8; index++)
    if (at(index, 6) !== (index % 2 === 0 ? 1 : 0) || at(6, index) !== (index % 2 === 0 ? 1 : 0))
      throw new Error('A timing line is broken.');

  const fixed = fixedModules(version, size);
  const bits: number[] = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++)
      for (let column = 0; column < 2; column++) {
        const x = right - column;
        // columns are read in pairs from the right, the first pair upward, then alternating;
        // the timing column is skipped without breaking the alternation
        const pair = right > 6 ? (size - 1 - right) / 2 : (size - 2 - right) / 2;
        const y = pair % 2 === 0 ? size - 1 - step : step;
        if (fixed[y * size + x]) continue;
        bits.push(at(x, y) ^ (masks[mask]!(x, y) ? 1 : 0));
      }
  }
  const codewords = new Uint8Array(Math.floor(bits.length / 8));
  for (let index = 0; index < codewords.length * 8; index++)
    codewords[index >>> 3]! |= bits[index]! << (7 - (index & 7));

  const [each, blocks] = blocksFor(codewords);
  const parts = deinterleave(codewords, each, blocks);
  parts.forEach((part, block) => {
    if (!wholeBlock(part, each)) throw new Error('Block ' + (block + 1) + ' is not whole.');
  });
  const data = new Uint8Array(codewords.length - each * blocks);
  let written = 0;
  for (const part of parts) {
    data.set(part.subarray(0, part.length - each), written);
    written += part.length - each;
  }

  let position = 0;
  const take = (width: number) => {
    let value = 0;
    for (let bit = 0; bit < width; bit++, position++)
      value = (value << 1) | ((data[position >>> 3]! >>> (7 - (position & 7))) & 1);
    return value;
  };
  const range = version <= 9 ? 0 : version <= 26 ? 1 : 2;
  const indicator = take(4);
  const out: number[] = [];
  let mode: ReadQR['mode'];
  if (indicator === 1) {
    mode = 'numeric';
    let count = take([10, 12, 14][range]!);
    for (; count >= 3; count -= 3)
      out.push(
        ...String(take(10))
          .padStart(3, '0')
          .split('')
          .map((digit) => digit.charCodeAt(0)),
      );
    if (count === 2)
      out.push(
        ...String(take(7))
          .padStart(2, '0')
          .split('')
          .map((digit) => digit.charCodeAt(0)),
      );
    if (count === 1) out.push(String(take(4)).charCodeAt(0));
  } else if (indicator === 2) {
    mode = 'alphanumeric';
    let count = take([9, 11, 13][range]!);
    for (; count >= 2; count -= 2) {
      const pair = take(11);
      out.push(alphanumeric.charCodeAt(Math.floor(pair / 45)), alphanumeric.charCodeAt(pair % 45));
    }
    if (count) out.push(alphanumeric.charCodeAt(take(6)));
  } else if (indicator === 4) {
    mode = 'bytes';
    const count = take([8, 16, 16][range]!);
    for (let index = 0; index < count; index++) out.push(take(8));
  } else throw new Error('Mode ' + indicator + ' is not read here.');
  return {
    version,
    correction,
    mask,
    mode,
    bytes: Uint8Array.from(out),
    codewords,
    data,
    blocks,
    correctionPerBlock: each,
  };
}
