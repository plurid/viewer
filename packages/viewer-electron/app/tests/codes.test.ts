import { deflateSync } from 'node:zlib';
import { existsSync, readFileSync } from 'node:fs';
import { chmod, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Codes } from '../src/desktop/barcodes/codes';
import type { CodeDetector, DetectedPicture } from '../src/desktop/barcodes/detector';
import { visionCodeDetector } from '../src/desktop/barcodes/detector';
import { createCodeHandlers } from '../src/desktop/ipc/code-handlers';
import { schemas } from '../src/desktop/ipc/schemas';
import { codePNG } from '../src/domain/barcodes/drawing';
import type { CodeCorners, DetectedCode, NewCodeRequest } from '../src/domain/barcodes/found';
import {
  codeFileName,
  foundCodeLimit,
  foundCodes,
  newCodeProblem,
  orderCodes,
} from '../src/domain/barcodes/found';
import { encodeQR, qrContentBytes, qrCorrections } from '../src/domain/barcodes/qr';
import { ean13Bars } from './support/ean13';
import { pngModules } from './support/png-modules';
import { readQR } from './support/qr-reader';
import { temporaryRoot } from '../tools/temporary';

const utf8 = (text: string) => new TextEncoder().encode(text);
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const signal = new AbortController().signal;
const square = (left: number, top: number, side = 0.1): CodeCorners => [
  [left, top],
  [left + side, top],
  [left + side, top + side],
  [left, top + side],
];

/** A decoder for tests: it reads the code Viewer drew, module by module, as a camera would. */
const reading: CodeDetector = async (png) => {
  const { size, modules } = pngModules(png);
  const read = readQR(modules, size);
  return {
    width: 100,
    height: 100,
    codes: [
      {
        symbology: 'QR',
        corners: square(0.1, 0.1, 0.8),
        text: text(read.bytes),
        data: read.data,
        version: read.version,
        correction: read.correction,
      },
    ],
  };
};
const codes = (detect: CodeDetector = reading) =>
  new Codes({
    detect,
    picture: async () => {
      throw new Error('No picture in this test.');
    },
  });
const request = (changes: Partial<NewCodeRequest> = {}): NewCodeRequest => ({
  destination: '/Users/a/Projects',
  name: 'QR code.svg',
  text: 'https://example.com/field-notes',
  correction: 'medium',
  format: 'svg',
  width: 40,
  scale: 16,
  ...changes,
});

describe('a new code file', () => {
  it('is written in the format asked for once its code has read back', async () => {
    const detect = vi.fn(reading);
    const svg = await codes(detect).make(request(), signal);
    expect(svg.toString('utf8')).toMatch(
      /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="40mm"/,
    );
    expect(detect).toHaveBeenCalledOnce();
    const pdf = await codes().make(request({ format: 'pdf', name: 'QR code.pdf' }), signal);
    expect(pdf.subarray(0, 9).toString('latin1')).toBe('%PDF-1.4\n');
    const png = await codes().make(
      request({ format: 'png', name: 'QR code.png', scale: 5 }),
      signal,
    );
    const drawn = pngModules(png);
    expect(text(readQR(drawn.modules, drawn.size).bytes)).toBe('https://example.com/field-notes');
    const expected = encodeQR('https://example.com/field-notes');
    expect(png.length).toBe(codePNG(expected, 5, (rows) => deflateSync(rows)).length);
  });

  it('holds the text as UTF-8 at the level asked for', async () => {
    const words = 'Grüße aus Köln, 日本語のメモ';
    for (const correction of qrCorrections) {
      let seen: DetectedPicture | undefined;
      const detect: CodeDetector = async (png, abort) => (seen = await reading(png, abort));
      await codes(detect).make(request({ text: words, correction }), signal);
      expect([seen!.codes[0]!.text, seen!.codes[0]!.correction]).toEqual([words, correction]);
    }
  });

  it('is not written when the code does not read back as one QR code with the same content', async () => {
    const answer =
      (found: DetectedCode[]): CodeDetector =>
      async () => ({
        width: 100,
        height: 100,
        codes: found,
      });
    const real = (await reading(codePNG(encodeQR('https://example.com/field-notes'), 4), signal))
      .codes[0]!;
    const refused = async (detect: CodeDetector, why: string) =>
      expect(codes(detect).make(request(), signal)).rejects.toThrow(
        `The code was not saved: ${why} Try a higher error correction or less content.`,
      );
    await refused(answer([]), 'it did not read back as one QR code.');
    await refused(answer([real, real]), 'it did not read back as one QR code.');
    await refused(
      answer([{ ...real, symbology: 'Aztec' }]),
      'it did not read back as one QR code.',
    );
    const other = (await reading(codePNG(encodeQR('https://example.com/field-note5'), 4), signal))
      .codes[0]!;
    await refused(answer([other]), 'it read back with different content.');
    await refused(answer([{ ...real, data: undefined }]), 'it read back with different content.');
    // the same bytes, shown in another character set by the reader
    await refused(
      answer([{ ...real, text: 'https://example.com/field-notes\u00a0' }]),
      'a Mac or iPhone reads its text differently from what was typed.',
    );
    await expect(
      codes(async () => {
        throw new Error('The picture could not be read for codes.');
      }).make(request(), signal),
    ).rejects.toThrow('The picture could not be read for codes.');
  });

  it('is refused before any drawing when the request does not add up', async () => {
    const detect = vi.fn(reading);
    const made = codes(detect);
    const cases: [Partial<NewCodeRequest>, string][] = [
      [{ text: '' }, 'Enter what the code holds.'],
      [{ name: 'QR code.png' }, 'Enter a name that ends in .svg.'],
      [{ name: '.svg' }, 'Enter a name that ends in .svg.'],
      [{ width: 5 }, 'Choose a width from 10 to 500 mm.'],
      [{ width: Number.NaN }, 'Choose a width from 10 to 500 mm.'],
      [{ format: 'png', name: 'a.png', scale: 2 }, 'Choose 4 to 64 pixels a module.'],
      [{ format: 'png', name: 'a.png', scale: 8.5 }, 'Choose 4 to 64 pixels a module.'],
    ];
    for (const [changes, message] of cases) {
      expect(newCodeProblem(request(changes))).toBe(message);
      await expect(made.make(request(changes), signal)).rejects.toThrow(message);
    }
    await expect(made.make(request({ text: 'a'.repeat(3000) }), signal)).rejects.toThrow(
      'This is 3,000 bytes. A QR code holds at most 2,331 at this error correction.',
    );
    expect(detect).not.toHaveBeenCalled();
    expect(newCodeProblem(request())).toBeUndefined();
  });

  it('takes its format’s extension in place of another code format’s', () => {
    expect(codeFileName('QR code.svg', 'png')).toBe('QR code.png');
    expect(codeFileName('Wi-Fi for guests', 'pdf')).toBe('Wi-Fi for guests.pdf');
    expect(codeFileName('v1.2 label', 'svg')).toBe('v1.2 label.svg');
    expect(codeFileName('  Bin 12.PNG ', 'svg')).toBe('Bin 12.svg');
    expect(codeFileName('   ', 'svg')).toBe('');
  });
});

describe('the content of a QR code from its codewords', () => {
  it('is the bytes that went in, for digits, capital letters and bytes', () => {
    const cases: (string | Uint8Array)[] = [
      '8675309',
      '0',
      'HELLO WORLD $%*+-./:',
      'A',
      'Grüße aus Köln',
      Uint8Array.from([0, 255, 128, 10, 13, 0xc3]),
      'a'.repeat(400),
    ];
    for (const content of cases) {
      const code = encodeQR(content);
      const read = readQR(code.modules, code.size);
      const bytes = typeof content === 'string' ? utf8(content) : content;
      expect(Array.from(qrContentBytes(read.data, read.version)!)).toEqual(Array.from(bytes));
    }
  });

  it('skips a character-set header, and gives nothing for what it does not read', () => {
    // ECI 26 (UTF-8), then the byte segment "é": 0111 00011010 0100 00000010 11000011 10101001 0000
    const eci = Uint8Array.from([0x71, 0xa4, 0x02, 0xc3, 0xa9, 0x00]);
    expect(Array.from(qrContentBytes(eci, 1)!)).toEqual([0xc3, 0xa9]);
    // Kanji mode
    expect(qrContentBytes(Uint8Array.from([0x80, 0x10, 0x00]), 1)).toBeUndefined();
    // a byte count that runs past the data
    expect(qrContentBytes(Uint8Array.from([0x40, 0x91, 0x23]), 1)).toBeUndefined();
    expect(qrContentBytes(Uint8Array.from([0x40, 0x10]), 41)).toBeUndefined();
  });
});

describe('codes found in a picture', () => {
  it('are numbered top to bottom, and left to right on one line', () => {
    const names = (found: { symbology: string }[]) => found.map((item) => item.symbology);
    const detected = [
      // each right-hand code sits a little higher than the one to its left, as on a tilted page
      { symbology: 'bottomRight', corners: square(0.7, 0.68) },
      { symbology: 'topRight', corners: square(0.7, 0.08) },
      { symbology: 'bottomLeft', corners: square(0.1, 0.7) },
      { symbology: 'topLeft', corners: square(0.1, 0.1) },
      { symbology: 'middle', corners: square(0.4, 0.4) },
    ];
    expect(names(orderCodes(detected))).toEqual([
      'topLeft',
      'topRight',
      'middle',
      'bottomLeft',
      'bottomRight',
    ]);
    // the same order whatever order the decoder reports them in
    expect(names(orderCodes([...detected].reverse()))).toEqual(names(orderCodes(detected)));
  });

  it('carry the fields read from their text, and the symbol each came from', () => {
    const found = foundCodes({ width: 800, height: 600 }, [
      { symbology: 'EAN13', corners: square(0.5, 0.5), text: '9780306406157' },
      { symbology: 'QR', corners: square(0.1, 0.1), text: 'WIFI:T:WPA;S:Lab;P:tr0ub4dor;;' },
    ]);
    expect([found.width, found.height, found.truncated]).toEqual([800, 600, false]);
    expect(found.codes.map((code) => [code.number, code.symbology, code.content.kind])).toEqual([
      [1, 'QR', 'wifi'],
      [2, 'EAN13', 'product'],
    ]);
    expect(found.codes[1]!.content.summary).toBe('ISBN 9780306406157');
  });

  it('show bytes that are not text by their length and first bytes', () => {
    const content = Uint8Array.from({ length: 80 }, (_unused, index) => 255 - index);
    const code = encodeQR(content);
    const read = readQR(code.modules, code.size);
    const found = foundCodes({ width: 10, height: 10 }, [
      { symbology: 'QR', corners: square(0, 0), data: read.data, version: read.version },
    ]).codes[0]!;
    expect(found.text).toBeUndefined();
    expect(found.bytes!.length).toBe(80);
    expect(found.bytes!.hex.startsWith('ff fe fd fc')).toBe(true);
    expect(found.bytes!.hex.endsWith(' …')).toBe(true);
    expect(found.content.summary).toBe('80 bytes that are not text');
    const unread = foundCodes({ width: 10, height: 10 }, [
      { symbology: 'Aztec', corners: square(0, 0) },
    ]).codes[0]!;
    expect([unread.bytes, unread.content.summary]).toEqual([undefined, 'Content that is not text']);
  });

  it('list the first sixty-four and say that there are more', () => {
    const many = Array.from({ length: 70 }, (_unused, index) => ({
      symbology: 'QR',
      corners: square((index % 10) / 10, Math.floor(index / 10) / 10, 0.05),
      text: 'Bin ' + index,
    }));
    const found = foundCodes({ width: 10, height: 10 }, many);
    expect(found.codes).toHaveLength(foundCodeLimit);
    expect(found.truncated).toBe(true);
    expect(found.codes.at(-1)!.text).toBe('Bin 63');
  });

  it('are read from the picture a preview shows, which is let go afterwards, also on failure', async () => {
    const release = vi.fn();
    const png = codePNG(encodeQR('Shelf B4'), 4);
    const picture = vi.fn(async () => ({ data: png, release }));
    const found = await new Codes({ detect: reading, picture }).inFile(
      '/Users/a/label.png',
      signal,
    );
    expect(picture).toHaveBeenCalledWith('/Users/a/label.png', signal);
    expect(found.codes.map((code) => code.text)).toEqual(['Shelf B4']);
    expect(release).toHaveBeenCalledOnce();
    const failing = new Codes({
      detect: async () => {
        throw new Error('The picture could not be read for codes.');
      },
      picture,
    });
    await expect(failing.inFile('/Users/a/label.png', signal)).rejects.toThrow(
      'The picture could not be read for codes.',
    );
    expect(release).toHaveBeenCalledTimes(2);
  });
});

describe('the code requests of a window', () => {
  const ports = (agent = false) => {
    const made = Buffer.from('<svg/>');
    const inFile = vi.fn(async () => ({ width: 1, height: 1, codes: [], truncated: false }));
    const make = vi.fn(async (_request: NewCodeRequest, _signal: AbortSignal) => made);
    const createFile = vi.fn(() => 'job-1');
    const documentRead = vi.fn(
      (
        _id: string,
        _request: string,
        read: (file: string, signal: AbortSignal) => unknown,
        _owner: number,
      ) => Promise.resolve(read('/Users/a/label.png', signal)),
    );
    const handlers = createCodeHandlers({
      codes: { inFile, make },
      resources: { documentRead } as never,
      operations: { createFile },
      isAgent: () => agent,
    });
    return { handlers, inFile, make, createFile, documentRead, made };
  };

  it('read codes through the preview the window holds, and start one job for a new code', async () => {
    const { handlers, inFile, make, createFile, documentRead, made } = ports();
    await handlers.imageCodes(['resource-1', 'request-1'], 7);
    expect(documentRead.mock.calls[0]!.slice(0, 2)).toEqual(['resource-1', 'request-1']);
    expect(documentRead.mock.calls[0]![3]).toBe(7);
    expect(inFile).toHaveBeenCalledWith('/Users/a/label.png', signal);
    expect(await handlers.createCode([request()], 7)).toBe('job-1');
    expect(make.mock.calls[0]![0]).toEqual(request());
    expect(createFile).toHaveBeenCalledWith('/Users/a/Projects', 'QR code.svg', made, 'person');
  });

  it('serve no agent: a code can hold a password', async () => {
    const { handlers, inFile, make, createFile } = ports(true);
    await expect(handlers.imageCodes(['resource-1', 'request-1'], 7)).rejects.toThrow(
      'Only a person can read the codes in a picture.',
    );
    await expect(handlers.createCode([request()], 7)).rejects.toThrow(
      'Only a person can make a code.',
    );
    expect([inFile.mock.calls, make.mock.calls, createFile.mock.calls]).toEqual([[], [], []]);
  });

  it('start nothing when the code does not read back, or the folder is not a full path', async () => {
    const { handlers, make, createFile } = ports();
    make.mockRejectedValueOnce(new Error('The code was not saved: it did not read back.'));
    await expect(handlers.createCode([request()], 7)).rejects.toThrow('The code was not saved');
    await expect(handlers.createCode([request({ destination: 'Projects' })], 7)).rejects.toThrow();
    expect(createFile).not.toHaveBeenCalled();
  });

  it('are checked at the boundary: no extra field, no unknown format, no text past the limit', () => {
    const parse = (value: unknown) => schemas.createCode.safeParse([value]).success;
    expect(parse(request())).toBe(true);
    expect(parse({ ...request(), bytes: 'AAAA' })).toBe(false);
    expect(parse(request({ format: 'gif' as never }))).toBe(false);
    expect(parse(request({ text: 'a'.repeat(8193) }))).toBe(false);
    expect(parse(request({ destination: 'relative/folder' }))).toBe(false);
    expect(parse(request({ scale: 3 }))).toBe(false);
    expect(schemas.imageCodes.safeParse(['resource-1']).success).toBe(false);
  });
});

describe('the reply of a code reader', () => {
  /** A stand-in for the helper that writes what it is given on standard output. */
  async function standIn(output: string): Promise<CodeDetector> {
    const root = await temporaryRoot('viewer-code-reader-');
    const file = path.join(root, 'reader');
    await writeFile(file, `#!/bin/sh\ncat > /dev/null\nprintf '%s' '${output}'\n`);
    await chmod(file, 0o755);
    return visionCodeDetector(file);
  }
  const picture = codePNG({ size: 21, modules: new Uint8Array(21 * 21) }, 8);
  const empty = '{"width":168,"height":168,"codes":[]}';

  it.runIf(process.platform !== 'win32')(
    'is one answer and nothing else: text after it, or before it, is refused in words',
    async () => {
      expect(await (await standIn(empty))(picture, signal)).toEqual({
        width: 168,
        height: 168,
        codes: [],
      });
      // what a framework printing on standard output did to the reply on macOS 26
      for (const output of [
        empty + 'Context leak detected',
        'warning: no accelerator\n' + empty,
        '',
        '{"width":168',
      ])
        await expect((await standIn(output))(picture, signal), output).rejects.toThrow(
          'The code reader gave an answer Viewer does not know.',
        );
      await expect(
        (await standIn('{"width":168,"height":168,"codes":[],"more":1}'))(picture, signal),
      ).rejects.toThrow('The code reader gave an answer Viewer does not know.');
    },
  );

  it('leaves the helpers that use Vision through a copy of the pipe of its own', () => {
    // a framework's own printing goes to standard error, never into the reply
    for (const source of ['tools/barcodes.swift', 'tools/ocr.swift']) {
      const text = readFileSync(path.resolve(source), 'utf8');
      expect(text, source).toContain('let replyDescriptor = dup(STDOUT_FILENO)');
      expect(text, source).toContain('dup2(STDERR_FILENO, STDOUT_FILENO) >= 0');
      expect(text, source).toMatch(/\breply\.write\(/);
      expect(text, source).not.toContain('FileHandle.standardOutput');
      expect(text, source).not.toMatch(/\bprint\(/);
    }
  });
});

const helper = path.resolve('assets/viewer-barcodes');
describe.runIf(process.platform === 'darwin' && existsSync(helper))(
  'macOS Vision, in its helper',
  () => {
    const detect = visionCodeDetector(helper);
    const picture = (content: string | Uint8Array, correction = qrCorrections[1]) =>
      codePNG(encodeQR(content, { correction }), 6, (rows) => deflateSync(rows));

    it('reads back every size of code Viewer draws, at each level in turn', async () => {
      for (let version = 1; version <= 40; version += 3) {
        const correction = qrCorrections[version % 4]!;
        const length = version === 1 ? 5 : Math.floor(version * version * 0.9) + 8;
        const content = Array.from({ length }, (_unused, index) =>
          String.fromCharCode(97 + ((index * 7) % 26)),
        ).join('');
        const code = encodeQR(content, { correction, minVersion: version });
        const scale = Math.max(3, Math.min(6, Math.floor(1400 / (code.size + 8))));
        const found = await detect(
          codePNG(code, scale, (rows) => deflateSync(rows)),
          signal,
        );
        expect([version, found.codes.length]).toEqual([version, 1]);
        const read = found.codes[0]!;
        expect([read.symbology, read.version, read.correction, read.text]).toEqual([
          'QR',
          code.version,
          correction,
          content,
        ]);
        expect(text(qrContentBytes(read.data!, read.version!)!)).toBe(content);
      }
    }, 120_000);

    it('gives the corners of the code within the picture, from its top left', async () => {
      const code = encodeQR('https://example.com/field-notes');
      const found = await detect(codePNG(code, 8), signal);
      const quiet = 4 / (code.size + 8);
      const [topLeft, topRight, bottomRight, bottomLeft] = found.codes[0]!.corners;
      expect(topLeft[0]).toBeCloseTo(quiet, 2);
      expect(topLeft[1]).toBeCloseTo(quiet, 2);
      expect(topRight[0]).toBeCloseTo(1 - quiet, 2);
      expect(bottomRight[1]).toBeCloseTo(1 - quiet, 2);
      expect(bottomLeft[0]).toBeCloseTo(quiet, 2);
      expect([found.width, found.height]).toEqual([(code.size + 8) * 8, (code.size + 8) * 8]);
    });

    it('reads text in UTF-8, digits and capital letters, and hands over bytes that are not text', async () => {
      for (const content of ['Grüße aus Köln, 日本語のメモ', '8675309', 'HELLO WORLD $%*+-./:']) {
        const found = await detect(picture(content), signal);
        expect(found.codes.map((code) => code.text)).toEqual([content]);
      }
      const raw = Uint8Array.from([0, 255, 128, 10, 13, 0xc3, 1, 2, 3]);
      const binary = (await detect(picture(raw), signal)).codes[0]!;
      expect(binary.text).toBeUndefined();
      expect(Array.from(qrContentBytes(binary.data!, binary.version!)!)).toEqual(Array.from(raw));
    });

    it('reads a barcode and a QR code on one sheet, numbered in reading order', async () => {
      // a band of bars across the top, a QR code under it
      const size = 121;
      const modules = new Uint8Array(size * size);
      const bars = ean13Bars('9780306406157');
      for (let y = 6; y < 46; y++)
        for (let x = 0; x < bars.length; x++) modules[y * size + 13 + x] = Number(bars[x]);
      const label = encodeQR('Shelf B4, bin 12');
      for (let y = 0; y < label.size; y++)
        for (let x = 0; x < label.size; x++)
          modules[(60 + y) * size + 50 + x] = label.modules[y * label.size + x]!;
      const sheet = codePNG({ size, modules }, 6, (rows) => deflateSync(rows));
      const read = new Codes({
        detect,
        picture: async () => ({ data: sheet, release: () => {} }),
      });
      const found = await read.inFile('/Users/a/sheet.png', signal);
      expect(
        found.codes.map((code) => [
          code.number,
          code.symbology,
          code.content.kind,
          code.content.summary,
        ]),
      ).toEqual([
        [1, 'EAN13', 'product', 'ISBN 9780306406157'],
        [2, 'QR', 'text', 'Shelf B4, bin 12'],
      ]);
      expect(found.codes[0]!.content.cautions).toEqual([]);
      // the bars' box, within the sheet
      const [topLeft, , bottomRight] = found.codes[0]!.corners;
      expect(topLeft[1]).toBeLessThan(0.15);
      expect(bottomRight[1]).toBeLessThan(0.45);
    });

    it('makes a code file end to end, checked by the real reader', async () => {
      const made = new Codes({
        detect,
        picture: async () => {
          throw new Error('No picture in this test.');
        },
      });
      const svg = await made.make(
        request({ text: 'WIFI:T:WPA;S:Field office;P:correct\\;horse;;', correction: 'high' }),
        signal,
      );
      expect(svg.toString('utf8').startsWith('<svg ')).toBe(true);
    });

    it('finds nothing in a blank picture, and refuses what is not a PNG', async () => {
      const blank = codePNG({ size: 21, modules: new Uint8Array(21 * 21) }, 8);
      expect((await detect(blank, signal)).codes).toEqual([]);
      await expect(detect(Buffer.from('not a picture'), signal)).rejects.toThrow(
        'The picture could not be read for codes.',
      );
      const stopped = new AbortController();
      stopped.abort();
      await expect(detect(blank, stopped.signal)).rejects.toThrow();
    });
  },
);
