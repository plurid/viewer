import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  encodeQR,
  QRCapacityError,
  qrCapacity,
  qrCorrections,
  qrDataCodewords,
  qrMode,
  qrSize,
  qrVersionFor,
} from '../src/domain/barcodes/qr';
import type { QRCorrection } from '../src/domain/barcodes/qr';
import blocks from './fixtures/qr-blocks.json';
import reference from './fixtures/qr-reference.json';
import { readQR } from './support/qr-reader';

const utf8 = (text: string) => new TextEncoder().encode(text);
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const digest = (modules: Uint8Array) =>
  createHash('sha256').update(Array.from(modules).join('')).digest('hex');

describe('a QR code', () => {
  // tests/fixtures/qr-reference.json: the modules of Project Nayuki's QR Code generator
  // (qrcodegen 1.8.0), hashed row by row as 0 and 1
  it('has the modules of a reference encoder, and chooses the same mask', () => {
    for (const item of reference) {
      const content =
        typeof item.content === 'string'
          ? item.content
          : (item.content[0] as string).repeat(item.content[1] as number);
      const code = encodeQR(content, {
        correction: item.correction as QRCorrection,
        minVersion: item.minVersion,
        mask: item.forcedMask ?? undefined,
      });
      expect([content.slice(0, 40), code.version, code.mask, digest(code.modules)]).toEqual([
        content.slice(0, 40),
        item.version,
        item.mask,
        item.sha256,
      ]);
    }
  });

  // tests/fixtures/qr-blocks.json: blocks, correction codewords a block and data codewords for
  // each version, as the tables of two other encoders (segno 1.6.6 and qrcodegen 1.8.0) agree
  it('reads back whole at every version and level, in the blocks the standard gives it', () => {
    for (const correction of qrCorrections)
      for (let version = 1; version <= 40; version++) {
        // enough bytes to need this version: one more than the version before it holds
        const length = version === 1 ? 5 : qrCapacity(version - 1, correction, 'bytes') + 1;
        const content = Uint8Array.from({ length }, (_unused, index) => 97 + ((index * 7) % 26));
        const code = encodeQR(content, { correction });
        expect(code.size).toBe(17 + 4 * version);
        const read = readQR(code.modules, code.size);
        expect([read.version, read.correction, read.mask, read.mode]).toEqual([
          version,
          correction,
          code.mask,
          'bytes',
        ]);
        expect(read.data.length).toBe(qrDataCodewords(version, correction));
        expect([
          version,
          correction,
          read.blocks,
          read.correctionPerBlock,
          read.data.length,
        ]).toEqual([version, correction, ...blocks[correction][version - 1]!]);
        expect(Buffer.from(read.bytes).equals(Buffer.from(content))).toBe(true);
      }
  }, 60_000);

  it('holds what the standard’s capacity table says', () => {
    const table: [number, QRCorrection, number, number, number][] = [
      // version, level, digits, alphanumeric characters, bytes
      [1, 'low', 41, 25, 17],
      [1, 'medium', 34, 20, 14],
      [1, 'quartile', 27, 16, 11],
      [1, 'high', 17, 10, 7],
      [2, 'low', 77, 47, 32],
      [5, 'medium', 202, 122, 84],
      [10, 'low', 652, 395, 271],
      [10, 'high', 288, 174, 119],
      [27, 'quartile', 1933, 1172, 805],
      [40, 'low', 7089, 4296, 2953],
      [40, 'medium', 5596, 3391, 2331],
      [40, 'quartile', 3993, 2420, 1663],
      [40, 'high', 3057, 1852, 1273],
    ];
    for (const [version, correction, digits, characters, bytes] of table)
      expect([
        version,
        correction,
        qrCapacity(version, correction, 'numeric'),
        qrCapacity(version, correction, 'alphanumeric'),
        qrCapacity(version, correction, 'bytes'),
      ]).toEqual([version, correction, digits, characters, bytes]);
    expect(qrSize(1)).toBe(21);
    expect(qrSize(40)).toBe(177);
  });

  it('takes the smallest version that holds the content', () => {
    expect(encodeQR('a'.repeat(17), { correction: 'low' }).version).toBe(1);
    expect(encodeQR('a'.repeat(18), { correction: 'low' }).version).toBe(2);
    expect(encodeQR('a'.repeat(14), { correction: 'medium' }).version).toBe(1);
    expect(encodeQR('a'.repeat(15)).version).toBe(2);
    expect(encodeQR('a', { minVersion: 5 }).version).toBe(5);
    expect(qrVersionFor(2953, 'bytes', 'low')).toBe(40);
    expect(qrVersionFor(2954, 'bytes', 'low')).toBeUndefined();
  });

  it('packs digits and capital letters more tightly than bytes', () => {
    expect(qrMode(utf8('0123456789'))).toBe('numeric');
    expect(qrMode(utf8('HTTPS://EXAMPLE.COM/A-1 $%*+.:'))).toBe('alphanumeric');
    expect(qrMode(utf8('https://example.com/'))).toBe('bytes');
    expect(qrMode(utf8('Grüße'))).toBe('bytes');
    for (const content of ['8675309', '0', '00', '000', 'AC-42', 'A', 'HELLO WORLD $%*+-./:']) {
      const code = encodeQR(content);
      const read = readQR(code.modules, code.size);
      expect([read.mode, text(read.bytes)]).toEqual([code.mode, content]);
    }
    // 41 digits fit version 1 at the low level; 41 letters need version 3
    expect(encodeQR('7'.repeat(41), { correction: 'low' }).version).toBe(1);
    expect(encodeQR('a'.repeat(41), { correction: 'low' }).version).toBe(3);
  });

  it('stores text as UTF-8 and bytes as they are', () => {
    const words = 'Grüße aus Köln, 日本語のメモ';
    const code = encodeQR(words);
    expect(text(readQR(code.modules, code.size).bytes)).toBe(words);
    const raw = Uint8Array.from([0, 255, 128, 10, 13, 0xc3]);
    const binary = encodeQR(raw);
    expect(Array.from(readQR(binary.modules, binary.size).bytes)).toEqual(Array.from(raw));
  });

  it('uses the mask asked for, and otherwise one of the eight', () => {
    for (let mask = 0; mask < 8; mask++) {
      const code = encodeQR('The same content under each mask', { mask });
      const read = readQR(code.modules, code.size);
      expect([read.mask, text(read.bytes)]).toEqual([mask, 'The same content under each mask']);
    }
    expect(() => encodeQR('a', { mask: 8 })).toThrow('A QR code mask is from 0 to 7.');
    expect(() => encodeQR('a', { minVersion: 41 })).toThrow('A QR code version is from 1 to 40.');
  });

  it('says how much fits when the content is too long, and refuses nothing at all', () => {
    expect(() => encodeQR('a'.repeat(4000), { correction: 'low' })).toThrow(
      'This is 4,000 bytes. A QR code holds at most 2,953 at this error correction.',
    );
    expect(() => encodeQR('a'.repeat(1274), { correction: 'high' })).toThrow(QRCapacityError);
    expect(() => encodeQR('7'.repeat(7090), { correction: 'low' })).toThrow(
      'This is 7,090 digits. A QR code holds at most 7,089 at this error correction.',
    );
    expect(encodeQR('a'.repeat(2953), { correction: 'low' }).version).toBe(40);
    expect(() => encodeQR('')).toThrow('Enter what the code holds.');
    expect(() => encodeQR(new Uint8Array(0))).toThrow('Enter what the code holds.');
  });
});
