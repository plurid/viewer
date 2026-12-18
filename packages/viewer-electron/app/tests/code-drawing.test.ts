import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import {
  codePDF,
  codePixels,
  codePNG,
  codeSVG,
  qrQuietZone,
  storedDeflate,
} from '../src/domain/barcodes/drawing';
import { encodeQR } from '../src/domain/barcodes/qr';
import { readQR } from './support/qr-reader';

(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = pdfWorker;

const code = encodeQR('https://example.com/field-notes', { correction: 'quartile' });
const side = code.size + qrQuietZone * 2;
const content = (modules: Uint8Array) => new TextDecoder().decode(readQR(modules, code.size).bytes);

/** The modules a drawing shows, from its dark rectangles in module units. */
function fromRuns(rectangles: [number, number, number][]): Uint8Array {
  const modules = new Uint8Array(code.size * code.size);
  for (const [x, y, length] of rectangles)
    for (let step = 0; step < length; step++)
      modules[(y - qrQuietZone) * code.size + x - qrQuietZone + step] = 1;
  return modules;
}

interface Picture {
  width: number;
  height: number;
  bits: number;
  colorType: number;
  palette: number[];
  rows: Buffer;
}
/** A PNG's chunks, each checked against its CRC by Node's own zlib. */
function readPNG(file: Uint8Array): Picture {
  const bytes = Buffer.from(file);
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  const chunks: { type: string; data: Buffer }[] = [];
  for (let offset = 8; offset < bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    expect(bytes.readUInt32BE(offset + 8 + length)).toBe(
      crc32(bytes.subarray(offset + 4, offset + 8 + length)),
    );
    chunks.push({ type, data });
    offset += 12 + length;
  }
  expect(chunks.map((item) => item.type)).toEqual(['IHDR', 'PLTE', 'IDAT', 'IEND']);
  const header = chunks[0]!.data;
  return {
    width: header.readUInt32BE(0),
    height: header.readUInt32BE(4),
    bits: header[8]!,
    colorType: header[9]!,
    palette: Array.from(chunks[1]!.data),
    rows: inflateSync(chunks[2]!.data),
  };
}
/** The module under the middle of each `scale`-pixel square. */
function fromPixels(picture: Picture, scale: number): Uint8Array {
  const stride = 1 + Math.ceil(picture.width / 8);
  const pixel = (x: number, y: number) =>
    (picture.rows[y * stride + 1 + (x >>> 3)]! >>> (7 - (x & 7))) & 1;
  const modules = new Uint8Array(code.size * code.size);
  for (let y = 0; y < code.size; y++)
    for (let x = 0; x < code.size; x++) {
      const left = (x + qrQuietZone) * scale;
      const top = (y + qrQuietZone) * scale;
      const value = pixel(left, top);
      // every pixel of the module is the same
      for (let dy = 0; dy < scale; dy++)
        for (let dx = 0; dx < scale; dx++) expect(pixel(left + dx, top + dy)).toBe(value);
      modules[y * code.size + x] = value;
    }
  return modules;
}

describe('a code as SVG', () => {
  it('is one dark path on a white square, with four light modules around it', () => {
    const svg = codeSVG(code, 40);
    expect(svg).toContain(`width="40mm" height="40mm" viewBox="0 0 ${side} ${side}"`);
    expect(svg).toContain(`<rect width="${side}" height="${side}" fill="#ffffff"/>`);
    expect(svg.match(/<path /g)).toHaveLength(1);
    expect(svg).toContain('shape-rendering="crispEdges"');
    const runs = [...svg.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)].map(
      (match) => [Number(match[1]), Number(match[2]), Number(match[3])] as [number, number, number],
    );
    expect(runs.every(([x, y, length]) => x >= 4 && y >= 4 && x + length <= side - 4)).toBe(true);
    expect(content(fromRuns(runs))).toBe('https://example.com/field-notes');
    expect(Buffer.from(fromRuns(runs)).equals(Buffer.from(code.modules))).toBe(true);
    // nothing but the drawing: no script, link or outside reference
    expect(svg).not.toMatch(/<script|href|<image|<foreignObject|<!ENTITY/i);
  });

  it('keeps a width given in fractions of a millimetre', () => {
    expect(codeSVG(code, 25.4)).toContain('width="25.4mm" height="25.4mm"');
  });
});

describe('a code as PNG', () => {
  it('has whole pixels to a module, one bit each, white as entry 0 and black as entry 1', () => {
    for (const deflate of [storedDeflate, (rows: Uint8Array) => deflateSync(rows)]) {
      const picture = readPNG(codePNG(code, 5, deflate));
      expect([picture.width, picture.height]).toEqual([side * 5, side * 5]);
      expect(codePixels(code, 5)).toBe(side * 5);
      expect([picture.bits, picture.colorType]).toEqual([1, 3]);
      expect(picture.palette).toEqual([255, 255, 255, 0, 0, 0]);
      expect(picture.rows.length).toBe(side * 5 * (1 + Math.ceil((side * 5) / 8)));
      const modules = fromPixels(picture, 5);
      expect(Buffer.from(modules).equals(Buffer.from(code.modules))).toBe(true);
      expect(content(modules)).toBe('https://example.com/field-notes');
    }
  });

  it('leaves the quiet zone white and uses no row filter', () => {
    const picture = readPNG(codePNG(code, 4));
    const stride = 1 + Math.ceil(picture.width / 8);
    for (let y = 0; y < picture.height; y++) expect(picture.rows[y * stride]).toBe(0);
    for (let y = 0; y < qrQuietZone * 4; y++)
      expect(picture.rows.subarray(y * stride + 1, (y + 1) * stride).every((byte) => !byte)).toBe(
        true,
      );
  });

  it('stores more than one block when the rows pass 65,535 bytes', () => {
    const large = encodeQR('a'.repeat(1200), { correction: 'low' });
    const file = codePNG(large, 16);
    const picture = readPNG(file);
    expect(picture.rows.length).toBeGreaterThan(65535 * 2);
    expect(picture.width).toBe((large.size + 8) * 16);
  });

  it('refuses a picture larger than the preview decodes, and a part of a pixel', () => {
    const large = encodeQR('a'.repeat(2953), { correction: 'low' });
    expect(() => codePNG(large, 32)).toThrow(
      'The picture would be 5920 pixels on a side. Choose fewer pixels a module.',
    );
    expect(() => codePNG(code, 2.5)).toThrow('Choose whole pixels for a module.');
  });
});

describe('a code as PDF', () => {
  it('is one page of the width asked for that pdf.js reads: a white square and black rectangles', async () => {
    const file = codePDF(code, 50);
    const text = Buffer.from(file).toString('latin1');
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    // each cross-reference entry points at its object
    const table = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)![1]);
    expect(text.slice(table, table + 5)).toBe('xref\n');
    const offsets = [...text.slice(table).matchAll(/^(\d{10}) 00000 n $/gm)].map((match) =>
      Number(match[1]),
    );
    expect(offsets).toHaveLength(4);
    offsets.forEach((offset, index) =>
      expect(text.slice(offset, offset + 8)).toBe(`${index + 1} 0 obj\n`),
    );
    const stream = /<< \/Length (\d+) >>\nstream\n([\s\S]*)endstream/.exec(text)!;
    expect(stream[2]!.length).toBe(Number(stream[1]));

    const task = getDocument({ data: file });
    try {
      const document = await task.promise;
      expect(document.numPages).toBe(1);
      const page = await document.getPage(1);
      const points = (50 * 72) / 25.4;
      const [, , width, height] = page.view as [number, number, number, number];
      expect(width).toBeCloseTo(points, 2);
      expect(height).toBeCloseTo(points, 2);
      // white, a filled path, black, a filled path
      const operators = await page.getOperatorList();
      expect(operators.fnArray).toEqual([
        OPS.setFillRGBColor,
        OPS.constructPath,
        OPS.setFillRGBColor,
        OPS.constructPath,
      ]);
      expect(operators.argsArray.map((args: unknown[]) => args[0])).toEqual([
        '#ffffff',
        OPS.fill,
        '#000000',
        OPS.fill,
      ]);
    } finally {
      await task.destroy();
    }

    const unit = (50 * 72) / 25.4 / side;
    const rectangles = [...stream[2]!.matchAll(/^([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+) re$/gm)].map(
      (match) => match.slice(1, 5).map(Number) as [number, number, number, number],
    );
    const runs = rectangles.map(
      ([x, y, width]) =>
        [
          Math.round(x / unit),
          // from the top, as the modules are stored
          side - 1 - Math.round(y / unit),
          Math.round(width / unit),
        ] as [number, number, number],
    );
    expect(Buffer.from(fromRuns(runs)).equals(Buffer.from(code.modules))).toBe(true);
  });
});
