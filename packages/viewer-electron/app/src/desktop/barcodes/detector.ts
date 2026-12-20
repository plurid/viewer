import { z } from 'zod';
import type { CodeCorners, DetectedCode } from '../../domain/barcodes/found';
import { qrCorrections } from '../../domain/barcodes/qr';
import { runProcessor } from '../transforms/process';

export interface DetectedPicture {
  width: number;
  height: number;
  codes: DetectedCode[];
}
/** Finds the codes in a PNG picture. It reads the bytes it is given and nothing else. */
export type CodeDetector = (png: Uint8Array, signal: AbortSignal) => Promise<DetectedPicture>;

/** A build or a platform without a decoder. */
export const unavailableCodeDetector: CodeDetector = async () => {
  throw new Error('This build of Viewer can’t read codes.');
};

/** The helper refuses a larger picture (tools/barcodes.swift). */
export const detectorInputLimit = 48 * 1024 * 1024;

const fraction = z.number().min(0).max(1);
const point = z.tuple([fraction, fraction]);
const reply = z
  .object({
    width: z.number().int().min(1).max(8192),
    height: z.number().int().min(1).max(8192),
    codes: z
      .array(
        z
          .object({
            symbology: z.string().regex(/^[A-Za-z0-9]{1,40}$/),
            corners: z.tuple([point, point, point, point]),
            text: z.string().max(16_384).optional(),
            data: z.string().max(24_000).optional(),
            version: z.number().int().min(1).max(40).optional(),
            correction: z.enum(qrCorrections).optional(),
          })
          .strict(),
      )
      .max(256),
  })
  .strict();

/**
 * macOS Vision in its own short-lived process (`viewer-barcodes`): the picture goes in on standard
 * input, a bounded JSON reply comes out, and the process is ended at the timeout or on cancel.
 */
export function visionCodeDetector(helper: string): CodeDetector {
  return async (png, signal) => {
    if (png.length > detectorInputLimit)
      throw new Error('The picture is larger than 48 MB, the most a code reader takes.');
    let output: Buffer;
    try {
      output = await runProcessor(helper, [], [], signal, {
        input: Buffer.from(png.buffer, png.byteOffset, png.byteLength),
        timeout: 20_000,
        outputLimit: 8 * 1024 * 1024,
      });
    } catch (error) {
      signal.throwIfAborted();
      throw new Error('The picture could not be read for codes.', { cause: error });
    }
    const unknownAnswer = 'The code reader gave an answer Viewer does not know.';
    let answer: unknown;
    try {
      answer = JSON.parse(output.toString('utf8'));
    } catch {
      // anything beside the one reply, such as text a framework printed, is not an answer
      throw new Error(unknownAnswer);
    }
    const parsed = reply.safeParse(answer);
    if (!parsed.success) throw new Error(unknownAnswer);
    return {
      width: parsed.data.width,
      height: parsed.data.height,
      codes: parsed.data.codes.map((code) => ({
        symbology: code.symbology,
        corners: code.corners as CodeCorners,
        ...(code.text !== undefined ? { text: code.text } : {}),
        ...(code.data !== undefined
          ? { data: Uint8Array.from(Buffer.from(code.data, 'base64')) }
          : {}),
        ...(code.version !== undefined ? { version: code.version } : {}),
        ...(code.correction !== undefined ? { correction: code.correction } : {}),
      })),
    };
  };
}
