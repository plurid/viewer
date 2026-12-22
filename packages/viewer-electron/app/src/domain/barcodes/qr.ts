import { currentLanguage, tr } from '@/domain/language/text';
/**
 * QR CODE MATRICES (ISO/IEC 18004, Model 2, versions 1 to 40), built here so a generated code
 * needs no process and no network and is the same on every platform. One segment per code: digits,
 * the 45-character alphanumeric set, or bytes, whichever the whole content fits first.
 */

export const qrCorrections = ['low', 'medium', 'quartile', 'high'] as const;
export type QRCorrection = (typeof qrCorrections)[number];
export const qrModes = ['numeric', 'alphanumeric', 'bytes'] as const;
export type QRMode = (typeof qrModes)[number];
export const qrMaxVersion = 40;
export const qrMaskCount = 8;

export interface QRCode {
  /** 1 to 40. */
  version: number;
  /** Modules on a side: 17 + 4 × version. */
  size: number;
  correction: QRCorrection;
  mode: QRMode;
  /** 0 to 7. */
  mask: number;
  /** Row by row, 1 for a dark module. The quiet zone is not part of it. */
  modules: Uint8Array;
}
export interface QROptions {
  /** `medium` when not given. */
  correction?: QRCorrection;
  /** The smallest version to use; a larger one is taken when the content needs it. */
  minVersion?: number;
  /** A mask to use in place of the one with the lowest penalty. */
  mask?: number;
}

/** The share of codewords each level can restore. */
export const qrCorrectionShare: Readonly<Record<QRCorrection, number>> = {
  low: 7,
  medium: 15,
  quartile: 25,
  high: 30,
};

// Indexed by version, from 1; the first entry is unused.
const correctionCodewords: Readonly<Record<QRCorrection, readonly number[]>> = {
  low: [
    0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30,
    30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
  medium: [
    0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28,
    28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
  ],
  quartile: [
    0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30,
    30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
  high: [
    0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30,
    30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
};
const correctionBlocks: Readonly<Record<QRCorrection, readonly number[]>> = {
  low: [
    0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14,
    15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25,
  ],
  medium: [
    0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25,
    26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49,
  ],
  quartile: [
    0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34,
    34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68,
  ],
  high: [
    0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37,
    40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81,
  ],
};
/** The two bits that name the level in the format information. */
const formatBits: Readonly<Record<QRCorrection, number>> = {
  low: 1,
  medium: 0,
  quartile: 3,
  high: 2,
};
const modeIndicators: Readonly<Record<QRMode, number>> = {
  numeric: 1,
  alphanumeric: 2,
  bytes: 4,
};
/** Bits of the character count, for versions 1 to 9, 10 to 26 and 27 to 40. */
const countBits: Readonly<Record<QRMode, readonly [number, number, number]>> = {
  numeric: [10, 12, 14],
  alphanumeric: [9, 11, 13],
  bytes: [8, 16, 16],
};
const alphanumericSet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

export const qrSize = (version: number): number => 17 + 4 * version;

/** Modules left for data and correction once the fixed patterns are placed. */
function rawModules(version: number): number {
  let modules = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const alignments = Math.floor(version / 7) + 2;
    modules -= (25 * alignments - 10) * alignments - 55;
    if (version >= 7) modules -= 36;
  }
  return modules;
}
const rawCodewords = (version: number): number => Math.floor(rawModules(version) / 8);

/** Data codewords a version holds at a level, the correction codewords taken out. */
export function qrDataCodewords(version: number, correction: QRCorrection): number {
  return (
    rawCodewords(version) -
    correctionCodewords[correction][version]! * correctionBlocks[correction][version]!
  );
}

const countWidth = (mode: QRMode, version: number): number =>
  countBits[mode][version <= 9 ? 0 : version <= 26 ? 1 : 2];

/** Bits a segment of `length` characters (bytes, for the byte mode) takes, its header included. */
function segmentBits(mode: QRMode, length: number, version: number): number {
  const header = 4 + countWidth(mode, version);
  if (mode === 'numeric') return header + Math.floor(length / 3) * 10 + [0, 4, 7][length % 3]!;
  if (mode === 'alphanumeric') return header + Math.floor(length / 2) * 11 + (length % 2) * 6;
  return header + length * 8;
}

/** The most characters (bytes, for the byte mode) one code holds. */
export function qrCapacity(version: number, correction: QRCorrection, mode: QRMode): number {
  const bits = qrDataCodewords(version, correction) * 8 - 4 - countWidth(mode, version);
  if (mode === 'numeric') {
    const rest = bits % 10;
    return Math.floor(bits / 10) * 3 + (rest >= 7 ? 2 : rest >= 4 ? 1 : 0);
  }
  if (mode === 'alphanumeric') return Math.floor(bits / 11) * 2 + (bits % 11 >= 6 ? 1 : 0);
  return Math.floor(bits / 8);
}

/** The mode the whole content fits: the densest one first. */
export function qrMode(bytes: Uint8Array): QRMode {
  if (!bytes.length) return 'bytes';
  let numeric = true;
  for (const byte of bytes) {
    if (byte >= 0x30 && byte <= 0x39) continue;
    numeric = false;
    if (byte > 0x7f || !alphanumericSet.includes(String.fromCharCode(byte))) return 'bytes';
  }
  return numeric ? 'numeric' : 'alphanumeric';
}

export class QRCapacityError extends Error {
  constructor(
    readonly length: number,
    readonly capacity: number,
    readonly mode: QRMode,
    readonly correction: QRCorrection,
  ) {
    const unit = mode === 'bytes' ? 'bytes' : mode === 'numeric' ? 'digits' : 'characters';
    super(
      tr('This is {length} {unit}. A QR code holds at most ', {
        length: length.toLocaleString(currentLanguage()),
        unit,
      }) +
        tr('{capacity} at this error correction.', {
          capacity: capacity.toLocaleString(currentLanguage()),
        }),
    );
  }
}

/** The smallest version from `minimum` that holds the content, or none. */
export function qrVersionFor(
  length: number,
  mode: QRMode,
  correction: QRCorrection,
  minimum = 1,
): number | undefined {
  for (let version = Math.max(1, minimum); version <= qrMaxVersion; version++)
    if (segmentBits(mode, length, version) <= qrDataCodewords(version, correction) * 8)
      return version;
  return undefined;
}

class Bits {
  readonly values: number[] = [];
  append(value: number, width: number): void {
    for (let bit = width - 1; bit >= 0; bit--) this.values.push((value >>> bit) & 1);
  }
}

function dataCodewords(
  bytes: Uint8Array,
  mode: QRMode,
  version: number,
  correction: QRCorrection,
): Uint8Array {
  const bits = new Bits();
  bits.append(modeIndicators[mode], 4);
  bits.append(bytes.length, countWidth(mode, version));
  if (mode === 'numeric') {
    for (let index = 0; index < bytes.length; index += 3) {
      const group = Math.min(3, bytes.length - index);
      let value = 0;
      for (let digit = 0; digit < group; digit++)
        value = value * 10 + (bytes[index + digit]! - 0x30);
      bits.append(value, group * 3 + 1);
    }
  } else if (mode === 'alphanumeric') {
    const code = (byte: number) => alphanumericSet.indexOf(String.fromCharCode(byte));
    for (let index = 0; index + 1 < bytes.length; index += 2)
      bits.append(code(bytes[index]!) * 45 + code(bytes[index + 1]!), 11);
    if (bytes.length % 2) bits.append(code(bytes[bytes.length - 1]!), 6);
  } else for (const byte of bytes) bits.append(byte, 8);
  const capacity = qrDataCodewords(version, correction) * 8;
  // the terminator, then zeros to a whole codeword, then the two pad codewords in turn
  bits.append(0, Math.min(4, capacity - bits.values.length));
  bits.append(0, (8 - (bits.values.length % 8)) % 8);
  for (let pad = 0xec; bits.values.length < capacity; pad ^= 0xec ^ 0x11) bits.append(pad, 8);
  const codewords = new Uint8Array(capacity / 8);
  bits.values.forEach((bit, index) => {
    codewords[index >>> 3]! |= bit << (7 - (index & 7));
  });
  return codewords;
}

/** Multiplication in GF(2^8) modulo x^8 + x^4 + x^3 + x^2 + 1. */
function multiply(a: number, b: number): number {
  let product = 0;
  for (let bit = 7; bit >= 0; bit--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((b >>> bit) & 1) * a;
  }
  return product;
}
/** The Reed-Solomon generator polynomial of `degree`, its leading coefficient left out. */
function generator(degree: number): Uint8Array {
  const result = new Uint8Array(degree);
  result[degree - 1] = 1;
  let root = 1;
  for (let step = 0; step < degree; step++) {
    for (let index = 0; index < degree; index++) {
      result[index] = multiply(result[index]!, root);
      if (index + 1 < degree) result[index]! ^= result[index + 1]!;
    }
    root = multiply(root, 2);
  }
  return result;
}
function remainder(data: Uint8Array, divisor: Uint8Array): Uint8Array {
  const result = new Uint8Array(divisor.length);
  for (const byte of data) {
    const factor = byte ^ result[0]!;
    result.copyWithin(0, 1);
    result[result.length - 1] = 0;
    for (let index = 0; index < divisor.length; index++)
      result[index]! ^= multiply(divisor[index]!, factor);
  }
  return result;
}

/** The data split into blocks, each with its correction codewords, then interleaved. */
function interleaved(data: Uint8Array, version: number, correction: QRCorrection): Uint8Array {
  const blocks = correctionBlocks[correction][version]!;
  const blockCorrection = correctionCodewords[correction][version]!;
  const total = rawCodewords(version);
  const shortBlocks = blocks - (total % blocks);
  const shortLength = Math.floor(total / blocks) - blockCorrection;
  const divisor = generator(blockCorrection);
  const parts: { data: Uint8Array; correction: Uint8Array }[] = [];
  for (let block = 0, offset = 0; block < blocks; block++) {
    const length = shortLength + (block < shortBlocks ? 0 : 1);
    const part = data.subarray(offset, offset + length);
    parts.push({ data: part, correction: remainder(part, divisor) });
    offset += length;
  }
  const result = new Uint8Array(total);
  let written = 0;
  for (let index = 0; index <= shortLength; index++)
    for (const part of parts) if (index < part.data.length) result[written++] = part.data[index]!;
  for (let index = 0; index < blockCorrection; index++)
    for (const part of parts) result[written++] = part.correction[index]!;
  return result;
}

/** Centers of the alignment patterns along one axis. */
function alignmentCenters(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const centers = [6];
  for (let position = qrSize(version) - 7; centers.length < count; position -= step)
    centers.splice(1, 0, position);
  return centers;
}

class Grid {
  readonly modules: Uint8Array;
  /** Modules of the fixed patterns, which carry no data and take no mask. */
  readonly fixed: Uint8Array;
  constructor(readonly size: number) {
    this.modules = new Uint8Array(size * size);
    this.fixed = new Uint8Array(size * size);
  }
  set(x: number, y: number, dark: boolean | number): void {
    this.modules[y * this.size + x] = dark ? 1 : 0;
    this.fixed[y * this.size + x] = 1;
  }
  dark(x: number, y: number): boolean {
    return this.modules[y * this.size + x] === 1;
  }
}

function drawFinder(grid: Grid, centerX: number, centerY: number): void {
  for (let dy = -4; dy <= 4; dy++)
    for (let dx = -4; dx <= 4; dx++) {
      const x = centerX + dx;
      const y = centerY + dy;
      if (x < 0 || x >= grid.size || y < 0 || y >= grid.size) continue;
      const ring = Math.max(Math.abs(dx), Math.abs(dy));
      grid.set(x, y, ring !== 2 && ring !== 4);
    }
}
function drawAlignment(grid: Grid, centerX: number, centerY: number): void {
  for (let dy = -2; dy <= 2; dy++)
    for (let dx = -2; dx <= 2; dx++)
      grid.set(centerX + dx, centerY + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
}
function drawFormat(grid: Grid, correction: QRCorrection, mask: number): void {
  const data = (formatBits[correction] << 3) | mask;
  let rest = data;
  for (let step = 0; step < 10; step++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
  const bits = ((data << 10) | rest) ^ 0x5412;
  const bit = (index: number) => (bits >>> index) & 1;
  const { size } = grid;
  for (let index = 0; index <= 5; index++) grid.set(8, index, bit(index));
  grid.set(8, 7, bit(6));
  grid.set(8, 8, bit(7));
  grid.set(7, 8, bit(8));
  for (let index = 9; index < 15; index++) grid.set(14 - index, 8, bit(index));
  for (let index = 0; index < 8; index++) grid.set(size - 1 - index, 8, bit(index));
  for (let index = 8; index < 15; index++) grid.set(8, size - 15 + index, bit(index));
  grid.set(8, size - 8, true);
}
function drawVersion(grid: Grid, version: number): void {
  if (version < 7) return;
  let rest = version;
  for (let step = 0; step < 12; step++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
  const bits = (version << 12) | rest;
  for (let index = 0; index < 18; index++) {
    const dark = (bits >>> index) & 1;
    const a = grid.size - 11 + (index % 3);
    const b = Math.floor(index / 3);
    grid.set(a, b, dark);
    grid.set(b, a, dark);
  }
}
function drawFixed(grid: Grid, version: number, correction: QRCorrection): void {
  const { size } = grid;
  for (let index = 0; index < size; index++) {
    grid.set(6, index, index % 2 === 0);
    grid.set(index, 6, index % 2 === 0);
  }
  drawFinder(grid, 3, 3);
  drawFinder(grid, size - 4, 3);
  drawFinder(grid, 3, size - 4);
  const centers = alignmentCenters(version);
  const last = centers.length - 1;
  centers.forEach((x, column) =>
    centers.forEach((y, row) => {
      const corner =
        (column === 0 && row === 0) ||
        (column === 0 && row === last) ||
        (column === last && row === 0);
      if (!corner) drawAlignment(grid, x, y);
    }),
  );
  // reserved here, written again once the mask is chosen
  drawFormat(grid, correction, 0);
  drawVersion(grid, version);
}
function drawCodewords(grid: Grid, codewords: Uint8Array): void {
  const { size } = grid;
  let index = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++)
      for (let column = 0; column < 2; column++) {
        const x = right - column;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - step : step;
        if (grid.fixed[y * size + x] || index >= codewords.length * 8) continue;
        grid.modules[y * size + x] = (codewords[index >>> 3]! >>> (7 - (index & 7))) & 1;
        index++;
      }
  }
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
/** Applying a mask twice removes it. */
function applyMask(grid: Grid, mask: number): void {
  const { size } = grid;
  const inverts = masks[mask]!;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      if (!grid.fixed[y * size + x] && inverts(x, y)) grid.modules[y * size + x]! ^= 1;
}

/**
 * The lengths of the last seven runs along a line, newest first, for the finder-like pattern
 * 1:1:3:1:1 with light space four units wide on one side. The space outside the symbol counts as
 * light, as its quiet zone is.
 */
class Runs {
  private history = [0, 0, 0, 0, 0, 0, 0];
  constructor(private size: number) {}
  add(length: number): void {
    if (this.history[0] === 0) length += this.size;
    this.history.pop();
    this.history.unshift(length);
  }
  patterns(): number {
    const [after, unit, second, core, fourth, fifth, before] = this.history as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    const finder =
      unit > 0 && second === unit && core === unit * 3 && fourth === unit && fifth === unit;
    if (!finder) return 0;
    return (
      (after >= unit * 4 && before >= unit ? 1 : 0) + (before >= unit * 4 && after >= unit ? 1 : 0)
    );
  }
  /** Closes the line: a dark run ends, and the light space after the symbol is added. */
  finish(dark: boolean, length: number): number {
    if (dark) {
      this.add(length);
      length = 0;
    }
    this.add(length + this.size);
    return this.patterns();
  }
}
/** The four penalty rules of the standard; the mask with the lowest sum is used. */
function penalty(grid: Grid): number {
  const { size } = grid;
  let result = 0;
  for (const rows of [true, false])
    for (let line = 0; line < size; line++) {
      const runs = new Runs(size);
      let color = false;
      let run = 0;
      for (let position = 0; position < size; position++) {
        const dark = rows ? grid.dark(position, line) : grid.dark(line, position);
        if (dark === color) {
          run++;
          // five alike in a row cost 3, each one more costs 1
          if (run === 5) result += 3;
          else if (run > 5) result++;
          continue;
        }
        runs.add(run);
        if (!color) result += runs.patterns() * 40;
        color = dark;
        run = 1;
      }
      result += runs.finish(color, run) * 40;
    }
  for (let y = 0; y < size - 1; y++)
    for (let x = 0; x < size - 1; x++) {
      const color = grid.dark(x, y);
      if (
        color === grid.dark(x + 1, y) &&
        color === grid.dark(x, y + 1) &&
        color === grid.dark(x + 1, y + 1)
      )
        result += 3;
    }
  let dark = 0;
  for (const module of grid.modules) dark += module;
  const total = size * size;
  // each 5% the dark share is away from half costs 10
  result += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
  return result;
}

/**
 * The code for `content`: text as UTF-8, or bytes as they are. Throws `QRCapacityError` when no
 * version holds it at the level asked for.
 */
export function encodeQR(content: string | Uint8Array, options: QROptions = {}): QRCode {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  if (!bytes.length) throw new Error('Enter what the code holds.');
  const correction = options.correction ?? 'medium';
  const mode = qrMode(bytes);
  const minimum = options.minVersion ?? 1;
  if (!Number.isInteger(minimum) || minimum < 1 || minimum > qrMaxVersion)
    throw new Error('A QR code version is from 1 to 40.');
  const version = qrVersionFor(bytes.length, mode, correction, minimum);
  if (!version)
    throw new QRCapacityError(
      bytes.length,
      qrCapacity(qrMaxVersion, correction, mode),
      mode,
      correction,
    );
  const grid = new Grid(qrSize(version));
  drawFixed(grid, version, correction);
  drawCodewords(
    grid,
    interleaved(dataCodewords(bytes, mode, version, correction), version, correction),
  );
  let mask = options.mask;
  if (mask === undefined) {
    let lowest = Infinity;
    for (let candidate = 0; candidate < qrMaskCount; candidate++) {
      applyMask(grid, candidate);
      drawFormat(grid, correction, candidate);
      const score = penalty(grid);
      if (score < lowest) {
        lowest = score;
        mask = candidate;
      }
      applyMask(grid, candidate);
    }
  }
  if (mask === undefined || !Number.isInteger(mask) || mask < 0 || mask >= qrMaskCount)
    throw new Error('A QR code mask is from 0 to 7.');
  applyMask(grid, mask);
  drawFormat(grid, correction, mask);
  return { version, size: grid.size, correction, mode, mask, modules: grid.modules };
}

/**
 * The content of a QR code from its data codewords, as a decoder hands them over with their mode
 * and count bits still in place: digits and alphanumeric characters as ASCII, bytes as they are.
 * Undefined for what is not read here (Kanji, structured append) or does not add up.
 */
export function qrContentBytes(codewords: Uint8Array, version: number): Uint8Array | undefined {
  if (!Number.isInteger(version) || version < 1 || version > qrMaxVersion) return undefined;
  const total = codewords.length * 8;
  let position = 0;
  const take = (width: number): number | undefined => {
    if (position + width > total) return undefined;
    let value = 0;
    for (let bit = 0; bit < width; bit++, position++)
      value = (value << 1) | ((codewords[position >>> 3]! >>> (7 - (position & 7))) & 1);
    return value;
  };
  const content: number[] = [];
  for (;;) {
    // fewer than four bits left is the end, as a full terminator is
    const indicator = take(4);
    if (indicator === undefined || indicator === 0) return Uint8Array.from(content);
    if (indicator === 7) {
      // an extended channel interpretation: one, two or three bytes that name a character set
      const first = take(8);
      if (first === undefined) return undefined;
      if (first & 0x80 && take(first & 0x40 ? 16 : 8) === undefined) return undefined;
      continue;
    }
    const mode = qrModes.find((name) => modeIndicators[name] === indicator);
    if (!mode) return undefined;
    const count = take(countWidth(mode, version));
    if (count === undefined) return undefined;
    if (mode === 'bytes') {
      for (let index = 0; index < count; index++) {
        const byte = take(8);
        if (byte === undefined) return undefined;
        content.push(byte);
      }
      continue;
    }
    const group = mode === 'numeric' ? 3 : 2;
    for (let left = count; left > 0; left -= group) {
      const size = Math.min(group, left);
      const value = take(mode === 'numeric' ? size * 3 + 1 : size === 2 ? 11 : 6);
      if (value === undefined) return undefined;
      if (mode === 'numeric') {
        if (value >= 10 ** size) return undefined;
        for (const digit of String(value).padStart(size, '0')) content.push(digit.charCodeAt(0));
      } else {
        if (value >= 45 ** size) return undefined;
        if (size === 2) content.push(alphanumericSet.charCodeAt(Math.floor(value / 45)));
        content.push(alphanumericSet.charCodeAt(value % 45));
      }
    }
  }
}
