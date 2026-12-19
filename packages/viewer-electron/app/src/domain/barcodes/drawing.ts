/**
 * A CODE AS A FILE: one SVG path, PDF rectangles or exact PNG pixels, dark on light with the
 * quiet zone the standard asks for. The drawing is the same on every platform; the PNG's
 * compression is the caller's (the desktop has zlib, a test may store the bytes as they are).
 */

/** Square modules, row by row, 1 for dark: a QR code, or any matrix code. */
export interface CodeMatrix {
  size: number;
  modules: Uint8Array;
}

export const codeFormats = ['svg', 'pdf', 'png'] as const;
export type CodeFormat = (typeof codeFormats)[number];
export const codeFormatLabels: Readonly<Record<CodeFormat, string>> = {
  svg: 'SVG',
  pdf: 'PDF',
  png: 'PNG',
};
/** Light modules around a QR code, which a scanner needs to find it. */
export const qrQuietZone = 4;
/** The side of a printed code, quiet zone included. */
export const codeWidthLimits = { minimum: 10, maximum: 500, initial: 40 } as const;
/** Pixels to a module in a PNG. */
export const codeScaleLimits = { minimum: 4, maximum: 64, initial: 16 } as const;
/** A PNG side stays within what the preview decodes. */
export const codePixelLimit = 4096;

/** Horizontal runs of dark modules: `[x, y, length]`. */
function runs(code: CodeMatrix): [number, number, number][] {
  const result: [number, number, number][] = [];
  for (let y = 0; y < code.size; y++)
    for (let x = 0; x < code.size; x++) {
      if (!code.modules[y * code.size + x]) continue;
      const start = x;
      while (x + 1 < code.size && code.modules[y * code.size + x + 1]) x++;
      result.push([start, y, x - start + 1]);
    }
  return result;
}

const number = (value: number) => String(Math.round(value * 1000) / 1000);

/** The dark modules as one SVG path, in module units, the quiet zone left around them. */
export function codePath(code: CodeMatrix, quiet = qrQuietZone): string {
  return runs(code)
    .map(([x, y, length]) => `M${x + quiet} ${y + quiet}h${length}v1h-${length}z`)
    .join('');
}

/** A vector drawing `width` millimetres on a side, quiet zone included. */
export function codeSVG(code: CodeMatrix, width: number, quiet = qrQuietZone): string {
  const side = code.size + quiet * 2;
  const path = codePath(code, quiet);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${number(width)}mm" height="${number(width)}mm" ` +
    `viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges">` +
    `<rect width="${side}" height="${side}" fill="#ffffff"/>` +
    `<path fill="#000000" d="${path}"/></svg>\n`
  );
}

/** A one-page PDF `width` millimetres on a side: a white square and one black rectangle a run. */
export function codePDF(code: CodeMatrix, width: number, quiet = qrQuietZone): Uint8Array {
  const side = code.size + quiet * 2;
  const points = (width * 72) / 25.4;
  const unit = points / side;
  const content =
    `1 1 1 rg 0 0 ${number(points)} ${number(points)} re f\n0 0 0 rg\n` +
    runs(code)
      .map(
        ([x, y, length]) =>
          // a PDF page's origin is its lower left corner
          `${number((x + quiet) * unit)} ${number(points - (y + quiet + 1) * unit)} ` +
          `${number(length * unit)} ${number(unit)} re`,
      )
      .join('\n') +
    '\nf\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${number(points)} ${number(points)}] ` +
      '/Resources << >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
  ];
  let file = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(file.length);
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const table = file.length;
  file +=
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map((offset) => String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  // every character above is ASCII, so a character is a byte and the offsets hold
  return Uint8Array.from(file, (char) => char.charCodeAt(0));
}

const crcTable = Uint32Array.from({ length: 256 }, (_unused, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function crc(bytes: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of bytes) value = crcTable[(value ^ byte) & 0xff]! ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const result = new Uint8Array(12 + data.length);
  const view = new DataView(result.buffer);
  view.setUint32(0, data.length);
  for (let index = 0; index < 4; index++) result[4 + index] = type.charCodeAt(index);
  result.set(data, 8);
  view.setUint32(8 + data.length, crc(result.subarray(4, 8 + data.length)));
  return result;
}
/** A zlib stream that stores its input as it is, for a caller without a compressor. */
export function storedDeflate(data: Uint8Array): Uint8Array {
  const blocks = Math.max(1, Math.ceil(data.length / 65535));
  const result = new Uint8Array(2 + blocks * 5 + data.length + 4);
  result.set([0x78, 0x01]);
  let written = 2;
  for (let block = 0; block < blocks; block++) {
    const part = data.subarray(block * 65535, (block + 1) * 65535);
    result.set(
      [
        block === blocks - 1 ? 1 : 0,
        part.length & 0xff,
        part.length >>> 8,
        ~part.length & 0xff,
        (~part.length >>> 8) & 0xff,
      ],
      written,
    );
    result.set(part, written + 5);
    written += 5 + part.length;
  }
  let a = 1;
  let b = 0;
  for (const byte of data) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  new DataView(result.buffer).setUint32(written, ((b << 16) | a) >>> 0);
  return result;
}

/** The pixels a PNG at `scale` pixels to a module is on a side, quiet zone included. */
export const codePixels = (code: CodeMatrix, scale: number, quiet = qrQuietZone): number =>
  (code.size + quiet * 2) * scale;

/**
 * A PNG with `scale` whole pixels to a module: one bit a pixel, black and white. `deflate` makes
 * the zlib stream of the image rows.
 */
export function codePNG(
  code: CodeMatrix,
  scale: number,
  deflate: (rows: Uint8Array) => Uint8Array = storedDeflate,
  quiet = qrQuietZone,
): Uint8Array {
  if (!Number.isInteger(scale) || scale < 1) throw new Error('Choose whole pixels for a module.');
  const side = codePixels(code, scale, quiet);
  if (side > codePixelLimit)
    throw new Error(`The picture would be ${side} pixels on a side. Choose fewer pixels a module.`);
  const stride = 1 + Math.ceil(side / 8);
  const rows = new Uint8Array(stride * side);
  for (let y = 0; y < code.size; y++) {
    // one module row, then copied down for the rest of its pixel rows
    const first = (y + quiet) * scale * stride;
    for (let x = 0; x < code.size; x++) {
      if (!code.modules[y * code.size + x]) continue;
      for (let pixel = (x + quiet) * scale; pixel < (x + quiet + 1) * scale; pixel++)
        rows[first + 1 + (pixel >>> 3)]! |= 0x80 >>> (pixel & 7);
    }
    for (let copy = 1; copy < scale; copy++)
      rows.copyWithin(first + copy * stride, first, first + stride);
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, side);
  view.setUint32(4, side);
  // one bit a pixel, indexed: entry 0 is white and entry 1 black
  header.set([1, 3, 0, 0, 0], 8);
  const parts = [
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('PLTE', Uint8Array.from([255, 255, 255, 0, 0, 0])),
    chunk('IDAT', deflate(rows)),
    chunk('IEND', new Uint8Array(0)),
  ];
  const file = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    file.set(part, offset);
    offset += part.length;
  }
  return file;
}
