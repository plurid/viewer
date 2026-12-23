import { deflateSync } from 'node:zlib';
import type { CodeDetector } from './detector';
import { Slots } from '@/desktop/previews/slots';
import { codePDF, codePNG, codeSVG } from '@/domain/barcodes/drawing';
import type { FoundCodes, NewCodeRequest } from '@/domain/barcodes/found';
import { detectedBytes, foundCodes, newCodeProblem } from '@/domain/barcodes/found';
import type { QRCode } from '@/domain/barcodes/qr';
import { encodeQR } from '@/domain/barcodes/qr';

/** A picture as PNG bytes, held until `release`. */
export interface PictureLease {
  data: Uint8Array;
  release(): void;
}
interface CodePorts {
  detect: CodeDetector;
  /** The picture a preview shows of a file, as PNG, after the access check that guards it. */
  picture(file: string, signal: AbortSignal): Promise<PictureLease>;
}

/** Pixels to a module in the picture a new code is checked from. */
const checkScale = 8;
/** The largest codes get fewer pixels, so the picture stays within the reader's size. */
const checkPixels = 2048;
/** Pictures read at once: each is a process of its own with the picture in memory. */
const readers = 2;
/** The most pictures a window's pages may have waiting or being read. */
const pagesHeld = 8;

const zlib = (rows: Uint8Array) => deflateSync(rows);
const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, index) => byte === b[index]);

/**
 * CODES IN PICTURES AND NEW CODE FILES. Reading goes through the decoder in its own process. A
 * new code is drawn, read back by that same decoder and compared with what was asked for before
 * any file is written.
 */
export class Codes {
  private readonly reading = new Slots(readers);
  private pages = 0;

  constructor(private ports: CodePorts) {}

  private async inPicture(png: Uint8Array, signal: AbortSignal): Promise<FoundCodes> {
    const detected = await this.ports.detect(png, signal);
    return foundCodes(detected, detected.codes);
  }

  /** The codes in the picture a preview shows of a file. Files past the first two wait. */
  inFile(file: string, signal: AbortSignal): Promise<FoundCodes> {
    return this.reading.run(async () => {
      signal.throwIfAborted();
      const lease = await this.ports.picture(file, signal);
      try {
        return await this.inPicture(lease.data, signal);
      } finally {
        lease.release();
      }
    });
  }

  /** The codes in a page a window drew. The bytes are all it is given: it opens no file. */
  async inPage(png: Uint8Array, signal: AbortSignal): Promise<FoundCodes> {
    if (this.pages >= pagesHeld)
      throw new Error('Too many pages are being read for codes. Try again in a moment.');
    this.pages++;
    try {
      return await this.reading.run(() => {
        signal.throwIfAborted();
        return this.inPicture(png, signal);
      });
    } finally {
      this.pages--;
    }
  }

  /** The bytes of the file a request asks for, once its code has been read back. */
  async make(request: NewCodeRequest, signal: AbortSignal): Promise<Buffer> {
    const problem = newCodeProblem(request);
    if (problem) throw new Error(problem);
    const code = encodeQR(request.text, { correction: request.correction });
    await this.check(code, request.text, signal);
    if (request.format === 'svg') return Buffer.from(codeSVG(code, request.width), 'utf8');
    if (request.format === 'pdf') return Buffer.from(codePDF(code, request.width));
    return Buffer.from(codePNG(code, request.scale, zlib));
  }

  /** Draws the code as a picture and reads it back: one QR code, with the same bytes and text. */
  private async check(code: QRCode, text: string, signal: AbortSignal): Promise<void> {
    const scale = Math.max(3, Math.min(checkScale, Math.floor(checkPixels / (code.size + 8))));
    const found = await this.ports.detect(codePNG(code, scale, zlib), signal);
    const failed = (why: string) =>
      new Error(`The code was not saved: ${why} Try a higher error correction or less content.`);
    if (found.codes.length !== 1 || found.codes[0]!.symbology !== 'QR')
      throw failed('it did not read back as one QR code.');
    const read = found.codes[0]!;
    const bytes = detectedBytes(read);
    if (!bytes || !sameBytes(bytes, new TextEncoder().encode(text)))
      throw failed('it read back with different content.');
    if (read.text !== text)
      throw failed('a Mac or iPhone reads its text differently from what was typed.');
  }
}
