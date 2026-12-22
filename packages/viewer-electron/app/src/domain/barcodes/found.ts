/** CODES FOUND IN A PICTURE, and the request for a new code file. */
import { currentLanguage, tr } from '@/domain/language/text';
import type { CodeContent } from './content';
import { readCodeContent } from './content';
import type { CodeFormat } from './drawing';
import { codeFormats, codeScaleLimits, codeWidthLimits } from './drawing';
import type { QRCorrection } from './qr';
import { qrContentBytes, qrCorrections } from './qr';

/** A place in a picture as fractions of its width and height, from its top left corner. */
export type CodePoint = readonly [x: number, y: number];
/** A code's corners: its own top left, top right, bottom right and bottom left. */
export type CodeCorners = readonly [CodePoint, CodePoint, CodePoint, CodePoint];

/** What a decoder reports for one symbol. */
export interface DetectedCode {
  /** The decoder's name for the symbol, such as `QR` or `EAN13`. */
  symbology: string;
  corners: CodeCorners;
  /** The content as text, when the decoder could read it as text. */
  text?: string;
  /** A QR code's data codewords, mode and count bits included. */
  data?: Uint8Array;
  version?: number;
  correction?: QRCorrection;
}
export interface FoundCode {
  /** From 1, in reading order: the badge on the picture and the row in the list. */
  number: number;
  symbology: string;
  corners: CodeCorners;
  /** The content as text. Absent for bytes that are not text. */
  text?: string;
  /** Content that is not text: its length and its first bytes in hexadecimal. */
  bytes?: { length: number; hex: string };
  content: CodeContent;
}
export interface FoundCodes {
  /** The pixels of the picture that was read, which may be a smaller copy of the file's. */
  width: number;
  height: number;
  codes: FoundCode[];
  /** More codes were found than are listed. */
  truncated: boolean;
}
/** The most codes listed for one picture. */
export const foundCodeLimit = 64;
const shownBytes = 64;

const center = (corners: CodeCorners): CodePoint => [
  (corners[0][0] + corners[1][0] + corners[2][0] + corners[3][0]) / 4,
  (corners[0][1] + corners[1][1] + corners[2][1] + corners[3][1]) / 4,
];
const height = (corners: CodeCorners): number =>
  Math.max(...corners.map((point) => point[1])) - Math.min(...corners.map((point) => point[1]));

/**
 * Reading order: top to bottom, and left to right among codes on one line, so a code keeps its
 * number each time the picture is read. Two codes are on one line when the center of the lower
 * one is within half the height of the upper one.
 */
export function orderCodes<T extends { corners: CodeCorners }>(codes: readonly T[]): T[] {
  const byTop = [...codes].sort((a, b) => center(a.corners)[1] - center(b.corners)[1]);
  const lines: T[][] = [];
  for (const code of byTop) {
    const line = lines.at(-1);
    const first = line?.[0];
    if (
      line &&
      first &&
      center(code.corners)[1] - center(first.corners)[1] <= height(first.corners) / 2
    )
      line.push(code);
    else lines.push([code]);
  }
  return lines.flatMap((line) => line.sort((a, b) => center(a.corners)[0] - center(b.corners)[0]));
}

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(' ');

/** A QR code's content bytes, when the decoder passed its codewords and version. */
export function detectedBytes(code: DetectedCode): Uint8Array | undefined {
  return code.symbology === 'QR' && code.data && code.version
    ? qrContentBytes(code.data, code.version)
    : undefined;
}

/** What was detected, numbered in reading order, each with the fields read from its content. */
export function foundCodes(
  picture: { width: number; height: number },
  detected: readonly DetectedCode[],
): FoundCodes {
  const ordered = orderCodes(detected);
  return {
    width: picture.width,
    height: picture.height,
    truncated: ordered.length > foundCodeLimit,
    codes: ordered.slice(0, foundCodeLimit).map((code, index) => {
      const bytes = code.text === undefined ? detectedBytes(code) : undefined;
      return {
        number: index + 1,
        symbology: code.symbology,
        corners: code.corners,
        ...(code.text !== undefined ? { text: code.text } : {}),
        ...(bytes
          ? {
              bytes: {
                length: bytes.length,
                hex: hex(bytes.subarray(0, shownBytes)) + (bytes.length > shownBytes ? ' …' : ''),
              },
            }
          : {}),
        content:
          code.text !== undefined
            ? readCodeContent(code.text, code.symbology)
            : {
                kind: 'text',
                summary: bytes
                  ? tr('{count} bytes that are not text', {
                      count: bytes.length.toLocaleString(currentLanguage()),
                    })
                  : tr('Content that is not text'),
                fields: [],
                cautions: [],
              },
      };
    }),
  };
}

/** A new QR code file, as the dialog asks for it. */
export interface NewCodeRequest {
  /** The folder the file is made in. */
  destination: string;
  /** The file's name, ending in the format's extension. */
  name: string;
  /** What the code holds, stored as UTF-8. */
  text: string;
  correction: QRCorrection;
  format: CodeFormat;
  /** Millimetres on a side for SVG and PDF, quiet zone included. */
  width: number;
  /** Pixels to a module for PNG. */
  scale: number;
}
/** The most text a request carries: more than any QR code holds. */
export const newCodeTextLimit = 8192;

/** `name` with the format's extension, replacing another code format's extension. */
export function codeFileName(name: string, format: CodeFormat): string {
  const trimmed = name.trim();
  const dot = trimmed.lastIndexOf('.');
  const extension = dot > 0 ? trimmed.slice(dot + 1).toLowerCase() : '';
  const stem = codeFormats.some((item) => item === extension) ? trimmed.slice(0, dot) : trimmed;
  return stem ? stem + '.' + format : '';
}

/** Why a request cannot be made, or undefined. The content's length is the encoder's to judge. */
export function newCodeProblem(request: NewCodeRequest): string | undefined {
  if (!request.text) return 'Enter what the code holds.';
  if (request.text.length > newCodeTextLimit) return 'This is more than a QR code holds.';
  if (!qrCorrections.includes(request.correction)) return 'Choose an error correction level.';
  if (!codeFormats.includes(request.format)) return 'Choose SVG, PDF or PNG.';
  if (!request.name.toLowerCase().endsWith('.' + request.format) || request.name.length < 5)
    return tr('Enter a name that ends in .{format}.', { format: request.format });
  if (request.format === 'png') {
    if (
      !Number.isInteger(request.scale) ||
      request.scale < codeScaleLimits.minimum ||
      request.scale > codeScaleLimits.maximum
    )
      return tr('Choose {minimum} to {maximum} pixels a module.', {
        minimum: codeScaleLimits.minimum,
        maximum: codeScaleLimits.maximum,
      });
  } else if (
    !Number.isFinite(request.width) ||
    request.width < codeWidthLimits.minimum ||
    request.width > codeWidthLimits.maximum
  )
    return tr('Choose a width from {minimum} to {maximum} mm.', {
      minimum: codeWidthLimits.minimum,
      maximum: codeWidthLimits.maximum,
    });
  return undefined;
}
