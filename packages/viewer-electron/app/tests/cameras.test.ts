import {
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cameraHelper, Cameras } from '@/desktop/cameras/cameras';
import { createCameraHandlers } from '@/desktop/ipc/camera-handlers';
import { Operations } from '@/desktop/operations/operations';
import type { CameraEvent, CameraImportResult, CameraItem } from '@/domain/files/cameras';
import { temporaryRoot, trashTemporary } from '@tools/temporary';
import { fakeCameraHelper, type FakeCamera, type FakeCameraItem } from './support/fake-cameras';

const taken = Date.UTC(2026, 5, 14, 9, 30);
let root: string;
let folder: string;
let trash: string;
let operations: Operations;
let cameras: Cameras;
let events: CameraEvent[];

/** What a person sees in the folder: a hidden test run keeps its empty private folders. */
const visible = async () =>
  (await readdir(folder)).filter((name) => !name.startsWith('.viewer-')).sort();

const access = vi.fn(async (_files: readonly string[]) => {});
const photo = async (name: string, bytes = name, more: Partial<FakeCameraItem> = {}) => {
  const file = path.join(root, `device-${name.replaceAll('/', '_')}`);
  await writeFile(file, bytes);
  return { name, file, size: bytes.length, taken, ...more };
};
async function connect(items: FakeCameraItem[], more: Partial<FakeCamera> = {}): Promise<void> {
  const phone = { id: 'phone', name: 'Ana’s iPhone', kind: 'iPhone', items, ...more };
  cameras = new Cameras({
    launch: cameraHelper(await fakeCameraHelper(root, [phone])),
    access,
    operations,
    trash: (file) => rename(file, path.join(trash, path.basename(file))),
    emit: (_owner, event) => events.push(event),
  });
  await cameras.request(1, { kind: 'start' });
  await vi.waitFor(() =>
    expect(events).toContainEqual(expect.objectContaining({ kind: 'devices' })),
  );
  await cameras.request(1, { kind: 'open', device: 'phone' });
  const last = more.state ?? 'ready';
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ kind: 'state', state: last }));
}
const listed = (): CameraItem[] =>
  events.flatMap((event) => (event.kind === 'items' ? event.items : []));
const importAll = (skipExisting = true) =>
  cameras.request(1, {
    kind: 'import',
    items: listed().map((item) => item.id),
    destination: folder,
    skipExisting,
  }) as Promise<CameraImportResult>;

beforeEach(async () => {
  root = await realpath(await temporaryRoot('viewer-cameras-'));
  folder = path.join(root, 'Photos');
  trash = path.join(root, 'trash');
  await mkdir(folder);
  await mkdir(trash);
  events = [];
  access.mockReset().mockResolvedValue(undefined);
  operations = new Operations(
    async () => {
      throw new Error('An import never moves an item of the person’s to the Trash.');
    },
    () => undefined,
  );
});
afterEach(async () => {
  cameras.close();
  await operations.close();
  await trashTemporary(root);
});

describe('importing from a phone or camera', () => {
  it('lists a device and copies what is chosen, with the day it was taken', async () => {
    await connect([await photo('IMG_1.HEIC'), await photo('IMG_2.MOV')]);
    expect(listed().map((item) => item.name)).toEqual(['IMG_1.HEIC', 'IMG_2.MOV']);
    const result = await importAll();
    expect(result).toMatchObject({ skipped: 0, failed: [], cancelled: false });
    expect(result.saved).toEqual([path.join(folder, 'IMG_1.HEIC'), path.join(folder, 'IMG_2.MOV')]);
    expect(await visible()).toEqual(['IMG_1.HEIC', 'IMG_2.MOV']);
    expect(await readFile(path.join(folder, 'IMG_1.HEIC'), 'utf8')).toBe('IMG_1.HEIC');
    expect((await stat(path.join(folder, 'IMG_1.HEIC'))).mtimeMs).toBe(taken);
    expect(access).toHaveBeenCalledWith([folder]);
  });

  it('never replaces an item: it skips the same one and names another beside it', async () => {
    await writeFile(path.join(folder, 'IMG_1.HEIC'), 'IMG_1.HEIC');
    await writeFile(path.join(folder, 'IMG_2.HEIC'), 'a different picture');
    await connect([await photo('IMG_1.HEIC'), await photo('IMG_2.HEIC')]);
    expect(await importAll()).toMatchObject({ skipped: 1, failed: [] });
    expect(await visible()).toEqual(['IMG_1.HEIC', 'IMG_2 copy.HEIC', 'IMG_2.HEIC']);
    expect(await readFile(path.join(folder, 'IMG_2.HEIC'), 'utf8')).toBe('a different picture');
    expect(await importAll(false)).toMatchObject({ skipped: 0, failed: [] });
    expect(await visible()).toHaveLength(5);
  });

  it('keeps a part of an item out of the folder, and goes on with the next', async () => {
    await connect([
      await photo('part.mov', 'a long video', { fails: 'part' }),
      await photo('busy.mov', 'busy', { fails: 'refused' }),
      await photo('whole.mov'),
    ]);
    const result = await importAll();
    expect(result.failed).toEqual([
      { name: 'part.mov', reason: 'The device sent only part of this item.' },
      { name: 'busy.mov', reason: 'The device is busy.' },
    ]);
    expect(result.saved).toEqual([path.join(folder, 'whole.mov')]);
    expect((await readdir(folder)).filter((name) => name.endsWith('.mov'))).toEqual(['whole.mov']);
  });

  it('names what it could not bring from a device that was unplugged', async () => {
    await connect([
      await photo('first.jpg'),
      await photo('second.jpg', 'second', { fails: 'gone' }),
      await photo('third.jpg'),
    ]);
    const result = await importAll();
    expect(result.saved).toEqual([path.join(folder, 'first.jpg')]);
    expect(result.failed.map((item) => item.name)).toEqual(['second.jpg', 'third.jpg']);
    for (const { reason } of result.failed) expect(reason).toMatch(/disconnected|no longer/);
  });

  it('stops at a cancel and keeps what is already whole', async () => {
    await connect([await photo('first.jpg'), await photo('slow.mov'), await photo('last.jpg')]);
    const running = importAll();
    await vi.waitFor(async () =>
      expect(await readFile(path.join(root, 'requests.jsonl'), 'utf8')).toContain('"save":2'),
    );
    await cameras.request(1, { kind: 'cancel' });
    expect(await running).toMatchObject({
      saved: [path.join(folder, 'first.jpg')],
      failed: [],
      cancelled: true,
    });
  });

  it('gives a name from the device no way out of the folder', async () => {
    await connect([await photo('../../escape.jpg'), await photo('.hidden.jpg')]);
    const { saved } = await importAll();
    expect(saved.map((file) => path.dirname(file))).toEqual([folder, folder]);
    expect(await readdir(folder)).not.toContain('.hidden.jpg');
    expect(await readdir(path.dirname(root))).not.toContain('escape.jpg');
  });

  it('asks a device for nothing but its list, its small pictures and copies', async () => {
    await connect([await photo('IMG_1.HEIC')]);
    await expect(cameras.request(1, { kind: 'thumbnail', item: 1 })).resolves.toBe('');
    await expect(cameras.request(1, { kind: 'thumbnail', item: 99 })).resolves.toBe('');
    await importAll();
    const asked = (await readFile(path.join(root, 'requests.jsonl'), 'utf8')).trim().split('\n');
    expect(asked.map((line) => Object.keys(JSON.parse(line) as object)[0])).toEqual([
      'open',
      'thumbnail',
      'save',
    ]);
    const helper = await readFile('tools/cameras.swift', 'utf8');
    expect(helper).not.toMatch(
      /requestDeleteFiles|requestUploadFile|requestTakePicture|requestEject/,
    );
    expect(helper).toContain('.deleteAfterSuccessfulDownload: false');
  });

  it('ships in the direct build only', async () => {
    const forge = await readFile('forge.config.ts', 'utf8');
    expect(forge).toMatch(
      /process\.platform === 'darwin' && channel === 'direct'\s*\?\s*\['assets\/viewer-cameras'\]/,
    );
    expect(forge.match(/viewer-cameras/g)).toHaveLength(1);
  });

  it('says a locked phone is locked', async () => {
    await connect([await photo('IMG_1.HEIC')], { state: 'locked' });
    expect(listed()).toEqual([]);
  });

  it('imports into folders only, and only for the window that opened it', async () => {
    await connect([await photo('IMG_1.HEIC')]);
    const file = path.join(folder, 'note.txt');
    await writeFile(file, '');
    await symlink(folder, path.join(root, 'link'));
    const into = (destination: string, owner = 1) =>
      cameras.request(owner, { kind: 'import', items: [1], destination, skipExisting: true });
    await expect(into(file)).rejects.toThrow('Choose a folder');
    await expect(into(folder, 2)).rejects.toThrow('again');
    access.mockRejectedValueOnce(new Error('No access.'));
    await expect(into(folder)).rejects.toThrow('No access.');
    expect((await lstat(file)).size).toBe(0);
    expect(await readdir(folder)).toEqual(['note.txt']);
  });

  it('is never an agent’s', async () => {
    const request = vi.fn(async () => undefined);
    const { camera } = createCameraHandlers({ cameras: { request }, isAgent: (id) => id === 2 });
    await expect(camera([{ kind: 'start' }], 2)).rejects.toThrow('Only a person');
    await camera([{ kind: 'start' }], 1);
    expect(request).toHaveBeenCalledOnce();
    const none = createCameraHandlers({ isAgent: () => false });
    await expect(none.camera([{ kind: 'start' }], 1)).rejects.toThrow('This build');
  });
});
