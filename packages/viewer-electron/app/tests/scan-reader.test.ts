import { existsSync } from 'node:fs';
import { chmod, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ScanReader, ScanReaderUnavailable } from '@/desktop/search/scan-reader';
import { evidenceAnchorSchema } from '@/domain/files/inspection';
import { formPDF } from '@tools/playground/pdf-form';
import { temporaryRoot, trashTemporary } from '@tools/temporary';

let root = '';
let reader: ScanReader | undefined;
const signal = new AbortController().signal;
beforeEach(async () => {
  root = await temporaryRoot('viewer-scan-reader-');
});
afterEach(async () => {
  reader?.close();
  reader = undefined;
  await trashTemporary(root);
});
/** A stand-in that answers every file with one line. */
async function standIn(answer: string) {
  const file = path.join(root, 'helper');
  await writeFile(
    file,
    `#!${process.execPath}
let left = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  left = Buffer.concat([left, chunk]);
  while (left.length >= 5 && left.length >= 5 + left.readUInt32BE(1)) {
    left = left.subarray(5 + left.readUInt32BE(1));
    ${answer}
  }
});
`,
  );
  await chmod(file, 0o755);
  await writeFile(path.join(root, 'a.png'), 'picture');
  return new ScanReader(file);
}
const say = (value: unknown) =>
  `process.stdout.write(${JSON.stringify(JSON.stringify(value))} + '\\n');`;

it('keeps each line with its place, and says when pages were left out', async () => {
  reader = await standIn(
    say({
      count: 40,
      pages: [
        {
          page: 2,
          lines: [
            ['Ștefan', 0.5, 0.9, 0.6, 0.2],
            [' ', 0, 0, 1, 1],
          ],
        },
      ],
    }),
  );
  const file = path.join(root, 'a.png');
  const pdf = await reader.read(file, true, signal);
  expect(pdf).toEqual({
    truncated: true,
    evidence: [
      {
        source: 'scan:page 2',
        text: 'Ștefan',
        anchor: {
          kind: 'pdf',
          page: 2,
          search: false,
          region: [
            [0.5, 0.9],
            [1, 0.9],
            [1, 1],
            [0.5, 1],
          ],
        },
      },
    ],
  });
  const photo = await reader.read(file, false, signal);
  expect(photo.evidence[0]?.anchor).toEqual({
    kind: 'image',
    x: 0.5,
    y: 0.9,
    width: 0.5,
    height: expect.closeTo(0.1),
  });
  for (const { anchor } of [...pdf.evidence, ...photo.evidence])
    expect(evidenceAnchorSchema.safeParse(anchor).success).toBe(true);
});

it('starts again after a helper that stopped, and tells a missing one apart', async () => {
  reader = await standIn('process.exit(1);');
  const file = path.join(root, 'a.png');
  const stopped = await reader.read(file, false, signal).catch((error: unknown) => error);
  expect(stopped).toBeInstanceOf(Error);
  expect(stopped).not.toBeInstanceOf(ScanReaderUnavailable);
  await standIn(say({ error: 'unreadable' }));
  expect(await reader.read(file, false, signal)).toEqual({ evidence: [], truncated: false });
  const missing = new ScanReader(path.join(root, 'missing'));
  await expect(missing.read(file, false, signal)).rejects.toBeInstanceOf(ScanReaderUnavailable);
});

it('stops the helper when the reading is stopped', async () => {
  reader = await standIn('');
  const abort = new AbortController();
  const reading = reader.read(path.join(root, 'a.png'), false, abort.signal);
  setTimeout(() => abort.abort(), 50);
  await expect(reading).rejects.toThrow('Reading stopped.');
});

const helper = path.resolve('assets/viewer-ocr');
describe.runIf(process.platform === 'darwin' && existsSync(helper))('macOS, in its helper', () => {
  it('reads a page and a photo of it, one after the other, with places that match', async () => {
    const pdf = path.join(root, 'form.pdf');
    const photo = path.join(root, 'form.jpg');
    await writeFile(pdf, await formPDF());
    await promisify(execFile)('/usr/bin/sips', ['-s', 'format', 'jpeg', pdf, '--out', photo]);
    await writeFile(path.join(root, 'broken.png'), 'not a picture');
    reader = new ScanReader(helper);
    const page = await reader.read(pdf, true, signal);
    expect(await reader.read(path.join(root, 'broken.png'), false, signal)).toEqual({
      evidence: [],
      truncated: false,
    });
    const picture = await reader.read(photo, false, signal);
    for (const { evidence } of [page, picture])
      expect(evidence.map((part) => part.text).join('\n')).toContain('Workshop registration');
    const title = picture.evidence.find((part) => part.text.includes('Workshop registration'));
    // the title is at the top left of the form
    expect(title?.anchor).toMatchObject({ kind: 'image' });
    if (title?.anchor?.kind === 'image') {
      expect(title.anchor.y).toBeLessThan(0.2);
      expect(title.anchor.x).toBeLessThan(0.3);
    }
  }, 60_000);
});
