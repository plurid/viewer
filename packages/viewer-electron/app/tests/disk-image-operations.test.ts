import { lstat, mkdir, readFile, readdir, realpath, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OperationJob, OperationRequest } from '../src/domain/contracts';
import type {
  DiskImageMaker,
  DiskImageOptions,
  DiskImageWork,
} from '../src/desktop/operations/disk-images';
import { asAgent } from '../src/desktop/operations/actor';
import { Operations } from '../src/desktop/operations/operations';
import { schemas } from '../src/desktop/ipc/schemas';
import { temporaryRoot, trashTemporary } from '../tools/temporary';

let root: string;
let folder: string;
let trash: string;
let operations: Operations;
let calls: { source: string; target: string; options: DiskImageOptions }[];
let make: (target: string, work: DiskImageWork) => Promise<void>;

/** A stand-in for hdiutil: it writes the image's bytes where it is told to. */
const images: DiskImageMaker = {
  async create(source, target, options, work) {
    calls.push({ source, target, options });
    await make(target, work);
  },
};

beforeEach(async () => {
  root = await realpath(await temporaryRoot('viewer-disk-image-job-'));
  folder = path.join(root, 'Field notes');
  trash = path.join(root, 'trash');
  await mkdir(folder);
  await mkdir(trash);
  await writeFile(path.join(folder, 'Notes.txt'), 'River levels\n');
  calls = [];
  make = async (target, work) => {
    work.progress(0.5);
    await writeFile(target, 'image of the folder', { flag: 'wx' });
  };
  operations = new Operations(
    async (file) => {
      await rename(file, path.join(trash, path.basename(file) + '-' + crypto.randomUUID()));
    },
    () => undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    images,
  );
});
afterEach(async () => {
  await operations.close();
  vi.restoreAllMocks();
  await trashTemporary(root);
});

async function settled(id: string): Promise<OperationJob> {
  await vi.waitFor(
    () => {
      const job = operations.all().find((item) => item.id === id)!;
      expect(['completed', 'cancelled', 'failed']).toContain(job.status);
    },
    { timeout: 10000, interval: 10 },
  );
  return operations.all().find((item) => item.id === id)!;
}
const request = (changes: Partial<OperationRequest> = {}): OperationRequest => ({
  kind: 'disk-image',
  sources: [folder],
  destination: root,
  name: 'Field notes.dmg',
  imageFormat: 'compressed',
  ...changes,
});
const run = (changes: Partial<OperationRequest> = {}) =>
  settled(operations.start(request(changes)));
const stage = (name: string) => name.startsWith('.viewer-disk-image-');
/** What the job left beside the folder. A test run keeps each emptied stage folder, which the
 * app removes: it must hold nothing. */
async function beside(): Promise<string[]> {
  const names = (await readdir(root)).sort();
  for (const name of names.filter(stage)) expect(await readdir(path.join(root, name))).toEqual([]);
  return names.filter((name) => !stage(name));
}

describe.runIf(process.platform === 'darwin')('a disk image job', () => {
  it('writes the image in a private stage and publishes it beside the folder under its name', async () => {
    const job = await run();
    expect(job.status).toBe('completed');
    expect(job.errors).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.source).toBe(folder);
    // the tool adds .dmg to any other name, so the stage's file already ends in it
    expect(calls[0]!.target).toMatch(/\/\.viewer-disk-image-[^/]+\/item\.dmg$/);
    expect(path.dirname(path.dirname(calls[0]!.target))).toBe(root);
    expect(calls[0]!.options).toEqual({ format: 'compressed', volumeName: 'Field notes' });
    expect(await readFile(path.join(root, 'Field notes.dmg'), 'utf8')).toBe('image of the folder');
    expect(job.completed).toMatchObject([
      { source: folder, destination: path.join(root, 'Field notes.dmg') },
    ]);
    // the folder is read and left as it was; no stage stays behind
    expect(await readdir(folder)).toEqual(['Notes.txt']);
    expect(await beside()).toEqual(['Field notes', 'Field notes.dmg', 'trash']);
  });

  it('names the volume after the name the person typed, and passes the writable format', async () => {
    const job = await run({ name: 'Survey 2026.dmg', imageFormat: 'writable' });
    expect(job.status).toBe('completed');
    expect(calls[0]!.options).toEqual({ format: 'writable', volumeName: 'Survey 2026' });
    expect((await lstat(path.join(root, 'Survey 2026.dmg'))).isFile()).toBe(true);
  });

  it('takes a free name beside an existing image and never asks to replace it', async () => {
    await writeFile(path.join(root, 'Field notes.dmg'), 'an earlier image');
    const job = await run();
    expect(job.status).toBe('completed');
    expect(job.collision).toBeUndefined();
    expect(await readFile(path.join(root, 'Field notes.dmg'), 'utf8')).toBe('an earlier image');
    const made = job.completed[0]!.destination!;
    expect(made).not.toBe(path.join(root, 'Field notes.dmg'));
    expect(path.dirname(made)).toBe(root);
    expect(path.extname(made)).toBe('.dmg');
    expect(await readFile(made, 'utf8')).toBe('image of the folder');
    expect(calls[0]!.options.volumeName).toBe(path.basename(made, '.dmg'));
  });

  it('moves the new image to the Trash on Undo and leaves the folder alone', async () => {
    const job = await run();
    expect(job.undoable).toBe(true);
    await operations.undo(job.id);
    await expect(lstat(path.join(root, 'Field notes.dmg'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect((await readdir(trash)).some((name) => name.startsWith('Field notes.dmg-'))).toBe(true);
    expect(await readFile(path.join(folder, 'Notes.txt'), 'utf8')).toBe('River levels\n');
  });

  it('leaves no image and no partial file when it is cancelled', async () => {
    let started!: () => void;
    const running = new Promise<void>((resolve) => (started = resolve));
    make = (_target, work) =>
      new Promise<void>((_resolve, reject) => {
        started();
        work.signal.addEventListener('abort', () =>
          reject(new DOMException('The operation was aborted.', 'AbortError')),
        );
      });
    const id = operations.start(request());
    await running;
    operations.cancel(id);
    const job = await settled(id);
    expect(job.status).toBe('cancelled');
    expect(await beside()).toEqual(['Field notes', 'trash']);
  });

  it('reports the tool’s failure on the job and publishes nothing', async () => {
    make = async () => {
      throw new Error('The disk image could not be made: No space left on device.');
    };
    const job = await run();
    expect(job.status).toBe('failed');
    expect(job.errors).toEqual([
      { path: folder, message: 'The disk image could not be made: No space left on device.' },
    ]);
    expect(await beside()).toEqual(['Field notes', 'trash']);
  });

  it('is made from one folder, under a .dmg name, in a chosen format', async () => {
    const other = path.join(root, 'Other');
    await mkdir(other);
    expect(() => operations.start(request({ sources: [folder, other] }))).toThrow(
      'Make a disk image from one folder at a time.',
    );
    expect(() => operations.start(request({ name: 'Field notes.zip' }))).toThrow(
      'Enter a disk image name that ends in .dmg.',
    );
    expect(() => operations.start(request({ imageFormat: undefined }))).toThrow(
      'Choose a disk image format.',
    );
    expect(() => operations.start(request({ destination: undefined }))).toThrow(
      'Choose a destination folder.',
    );
    expect(() =>
      operations.start({
        kind: 'compress',
        sources: [folder],
        destination: root,
        name: 'Field notes.zip',
        imageFormat: 'compressed',
      }),
    ).toThrow('Only a disk image has an image format.');
    expect(calls).toEqual([]);
  });

  it('fails for a file, and for an image inside the folder it is made from', async () => {
    const notes = path.join(folder, 'Notes.txt');
    const file = await run({ sources: [notes], destination: root });
    expect(file.status).toBe('failed');
    expect(file.errors).toEqual([{ path: notes, message: 'A disk image is made from a folder.' }]);
    expect(calls).toEqual([]);
    const inside = await run({ destination: folder });
    expect(inside.status).toBe('failed');
    expect(inside.errors).toEqual([
      { path: folder, message: 'Save the disk image outside the folder it is made from.' },
    ]);
    expect(await readdir(folder)).toEqual(['Notes.txt']);
  });

  it('is never made for an agent', () => {
    expect(() => asAgent(() => operations.start(request()))).toThrow(
      'Only a person can make a disk image.',
    );
    expect(() => operations.start(request(), 'agent')).toThrow(
      'Only a person can make a disk image.',
    );
    expect(calls).toEqual([]);
  });
});

describe('a disk image request from a window', () => {
  it('carries one of the two formats', () => {
    const operate = (imageFormat: unknown) =>
      schemas.operate.safeParse([
        {
          kind: 'disk-image',
          sources: ['/projects/Field notes'],
          destination: '/projects',
          name: 'Field notes.dmg',
          imageFormat,
        },
      ]).success;
    expect(operate('compressed')).toBe(true);
    expect(operate('writable')).toBe(true);
    expect(operate('UDZO')).toBe(false);
    expect(operate('encrypted')).toBe(false);
  });
});
