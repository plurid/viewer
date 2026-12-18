import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, open, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  diskImageFileName,
  diskImageNameFor,
  diskImageVolumeName,
} from '../src/domain/operations/disk-images';
import { hdiutilDiskImages, unavailableDiskImages } from '../src/desktop/operations/disk-images';
import { temporaryRoot, trashTemporary } from '../tools/temporary';

let root: string;
let folder: string;
beforeEach(async () => {
  root = await realpath(await temporaryRoot('viewer-disk-image-'));
  folder = path.join(root, 'Field notes');
  await mkdir(path.join(folder, 'Photos'), { recursive: true });
  await writeFile(path.join(folder, 'Notes.txt'), 'River levels\n');
  await writeFile(path.join(folder, 'Photos', 'Bank.txt'), 'North bank\n');
});
afterEach(async () => {
  await trashTemporary(root);
});

/** A stand-in for the tool's process: its output and its end are the test's to give. */
function fakeTool() {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn((_signal?: string) => true),
  });
  const launch = vi.fn(
    (_file: string, _args: readonly string[]) => child as unknown as ChildProcess,
  );
  return { child, launch };
}
const work = (signal = new AbortController().signal) => ({
  signal,
  access: vi.fn(async (_files: readonly string[]) => {}),
  progress: vi.fn((_fraction: number) => {}),
});

describe('disk image names', () => {
  it('starts from the folder’s own name and adds .dmg to a typed name that lacks it', () => {
    expect(diskImageNameFor('Field notes')).toBe('Field notes.dmg');
    expect(diskImageFileName('Survey')).toBe('Survey.dmg');
    expect(diskImageFileName('  Survey.DMG ')).toBe('Survey.DMG');
    expect(diskImageFileName('Survey 2026.dmg')).toBe('Survey 2026.dmg');
    expect(diskImageFileName('   ')).toBe('');
  });

  it('names the volume as the image, without the extension', () => {
    expect(diskImageVolumeName('Field notes.dmg')).toBe('Field notes');
    expect(diskImageVolumeName('Survey.2026.DMG')).toBe('Survey.2026');
    expect(diskImageVolumeName('.dmg')).toBe('Disk Image');
  });
});

describe.runIf(process.platform === 'darwin')('making a disk image with hdiutil', () => {
  it('asks the tool for the folder, the format and the volume name, and reports its progress', async () => {
    const { child, launch } = fakeTool();
    const job = work();
    const target = path.join(root, 'stage', 'item.dmg');
    const made = hdiutilDiskImages(launch).create(
      folder,
      target,
      { format: 'compressed', volumeName: 'Field notes' },
      job,
    );
    await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
    expect(launch.mock.calls[0]).toEqual([
      '/usr/bin/hdiutil',
      [
        'create',
        '-srcfolder',
        folder,
        '-format',
        'UDZO',
        '-volname',
        'Field notes',
        '-puppetstrings',
        '-o',
        target,
      ],
    ]);
    expect(job.access).toHaveBeenCalledWith([folder, target]);
    child.stdout.write('PERCENT:-1.000000\nPERCENT:12.5');
    child.stdout.write('00000\nPERCENT:50.000000\ncreated: ' + target + '\n');
    child.emit('close', 0);
    await made;
    // -1 means the tool cannot tell yet; a line split across two chunks is read whole
    expect(job.progress.mock.calls.map(([fraction]) => fraction)).toEqual([0.125, 0.5]);
  });

  it('asks for a read/write image when the format is writable', async () => {
    const { child, launch } = fakeTool();
    const made = hdiutilDiskImages(launch).create(
      folder,
      path.join(root, 'item.dmg'),
      { format: 'writable', volumeName: 'Field notes' },
      work(),
    );
    await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
    expect(launch.mock.calls[0]![1]).toContain('UDRW');
    child.emit('close', 0);
    await made;
  });

  it('says why the tool failed, in the tool’s own words', async () => {
    const { child, launch } = fakeTool();
    const made = hdiutilDiskImages(launch).create(
      folder,
      path.join(root, 'item.dmg'),
      { format: 'compressed', volumeName: 'Field notes' },
      work(),
    );
    await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
    child.stderr.write('hdiutil: create failed - No space left on device\n');
    child.emit('close', 1);
    await expect(made).rejects.toThrow(
      'The disk image could not be made: No space left on device.',
    );
  });

  it('stops the tool when the job is cancelled, and ends as cancelled', async () => {
    const { child, launch } = fakeTool();
    const abort = new AbortController();
    const made = hdiutilDiskImages(launch).create(
      folder,
      path.join(root, 'item.dmg'),
      { format: 'compressed', volumeName: 'Field notes' },
      work(abort.signal),
    );
    await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
    abort.abort();
    expect(child.kill).toHaveBeenCalledWith('SIGTERM');
    child.stderr.write('hdiutil: create canceled\n');
    child.emit('close', 1);
    await expect(made).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('refuses a target that the tool would rename, and a source that is not a folder', async () => {
    const { launch } = fakeTool();
    const images = hdiutilDiskImages(launch);
    const options = { format: 'compressed', volumeName: 'Field notes' } as const;
    await expect(images.create(folder, path.join(root, 'item'), options, work())).rejects.toThrow(
      'A disk image is written under a name that ends in .dmg.',
    );
    await expect(
      images.create(path.join(folder, 'Notes.txt'), path.join(root, 'item.dmg'), options, work()),
    ).rejects.toThrow('A disk image is made from a folder.');
    expect(launch).not.toHaveBeenCalled();
  });

  it.runIf(existsSync('/usr/bin/hdiutil'))(
    'makes a real image from a folder and writes over nothing',
    async () => {
      const images = hdiutilDiskImages();
      const options = { format: 'compressed', volumeName: 'Field notes' } as const;
      const target = path.join(root, 'Field notes.dmg');
      const job = work();
      await images.create(folder, target, options, job);
      const size = (await stat(target)).size;
      expect(size).toBeGreaterThan(512);
      // a disk image ends with its `koly` trailer
      const file = await open(target, 'r');
      try {
        const trailer = Buffer.alloc(4);
        await file.read(trailer, 0, 4, size - 512);
        expect(trailer.toString('latin1')).toBe('koly');
      } finally {
        await file.close();
      }
      // the folder is read, never changed
      expect((await readdir(folder)).sort()).toEqual(['Notes.txt', 'Photos']);
      // an existing image stays as it is: the tool refuses to write over it
      await expect(images.create(folder, target, options, work())).rejects.toThrow(
        'The disk image could not be made: File exists.',
      );
      expect((await stat(target)).size).toBe(size);
    },
    60_000,
  );
});

describe('a build without disk images', () => {
  it('says so', async () => {
    await expect(
      unavailableDiskImages.create(
        '/folder',
        '/folder.dmg',
        { format: 'compressed', volumeName: 'Folder' },
        work(),
      ),
    ).rejects.toThrow('This build of Viewer can’t make disk images.');
  });
});
