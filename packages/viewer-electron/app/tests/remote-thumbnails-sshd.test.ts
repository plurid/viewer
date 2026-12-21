/**
 * Thumbnails of pictures on a server, against a real OpenSSH server on 127.0.0.1 (ADR 0023,
 * package 6): a picture is read whole on the browse lane as a thumbnail and made into a small PNG,
 * made again once it changed, and a picture over 16 MB or a file that is not a picture gets none.
 * The image processor is the app's utility process, which a test can not start: a decoder of PNG
 * files written for this test stands in for it. Opt-in, as the other `sshd` tests:
 * VIEWER_TEST_SSHD=1 starts a temporary server.
 */
import { mkdir, open, symlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RemoteConnections } from '../src/desktop/remote/connections';
import { RemoteThumbnails } from '../src/desktop/remote/thumbnails';
import { Thumbnails } from '../src/desktop/previews/thumbnails';
import { remoteLimits } from '../src/domain/remote/limits';
import { decodePNG, encodePNG } from '../tools/review/png';
import type { Picture } from '../tools/review/png';
import { connectLoopback, loopbackOwner } from './support/loopback-remote';
import type { LoopbackConnection } from './support/loopback-remote';
import { startLoopbackSSHD } from './support/loopback-sshd';
import type { LoopbackSSHD } from './support/loopback-sshd';
import { buildFakeSSH } from './support/remote-transport';

vi.mock('electron', () => ({
  utilityProcess: { fork: vi.fn() },
  shell: {},
  nativeImage: { createFromBuffer: vi.fn() },
}));

const enabled = process.env.VIEWER_TEST_SSHD === '1' && process.platform === 'darwin';
const size = 256;
const dated = 1_700_000_000;

let sshd: LoopbackSSHD;
let worker: string;
/** The kept folder of the server's account where this file's pictures are. */
let folder: string;
const cleanups: (() => Promise<void>)[] = [];

/** A picture of `width` by `height` whose colours run across it and down it. */
function gradient(width: number, height: number, blue: number): Buffer {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      pixels[at] = Math.round((x / (width - 1)) * 255);
      pixels[at + 1] = Math.round((y / (height - 1)) * 255);
      pixels[at + 2] = blue;
      pixels[at + 3] = 255;
    }
  }
  return encodePNG({ width, height, pixels });
}

/**
 * Stands in for the image processor: a PNG of at most `side` pixels a side, the picture's shape
 * kept, nearest pixel. It refuses what is not a PNG, as the processor refuses what it can not read.
 */
async function shrink(bytes: Buffer, side: number): Promise<Buffer> {
  const picture = decodePNG(bytes);
  const scale = Math.min(1, side / Math.max(picture.width, picture.height));
  const width = Math.max(1, Math.round(picture.width * scale));
  const height = Math.max(1, Math.round(picture.height * scale));
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (Math.floor(y / scale) * picture.width + Math.floor(x / scale)) * 4;
      pixels.set(picture.pixels.subarray(from, from + 4), (y * width + x) * 4);
    }
  }
  return encodePNG({ width, height, pixels });
}

/** The picture a thumbnail's data URL holds. */
function shown(dataURL: string): Picture {
  expect(dataURL).toMatch(/^data:image\/png;base64,/);
  return decodePNG(Buffer.from(dataURL.slice('data:image/png;base64,'.length), 'base64'));
}

async function thumbnailing() {
  const connection: LoopbackConnection = await connectLoopback(sshd, worker);
  cleanups.push(() => connection.remote.close());
  const calls: string[] = [];
  const perform: RemoteConnections['perform'] = (
    id,
    lane,
    request,
    signal,
    thumbnail,
    progress,
  ) => {
    calls.push(`${lane}${thumbnail ? ' thumbnail' : ''} ${request.type}`);
    return connection.remote.perform(id, lane, request, signal, thumbnail, progress);
  };
  const given: number[] = [];
  const decode = vi.fn(async (bytes: Buffer, side: number, _signal: AbortSignal) => {
    given.push(bytes.length);
    return shrink(bytes, side);
  });
  const thumbnails = new RemoteThumbnails({
    remote: { perform },
    thumbnails: new Thumbnails(undefined, undefined, decode),
  });
  return { ...connection, thumbnails, calls, decode, given };
}

describe.runIf(enabled)('thumbnails of server pictures, against a loopback sshd', () => {
  beforeAll(async () => {
    ({ worker } = await buildFakeSSH());
    sshd = await startLoopbackSSHD({ tty: false });
    folder = path.join(sshd.home, 'pictures');
    await mkdir(folder);
  }, 120_000);

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await sshd?.stop();
  });

  it('makes a small thumbnail of a picture, its shape kept, and makes it once', async () => {
    const cat = path.join(folder, 'cat.png');
    const bytes = gradient(640, 400, 40);
    await writeFile(cat, bytes);
    await utimes(cat, dated, dated);
    const { thumbnails, calls, given, decode, at } = await thumbnailing();
    const first = await thumbnails.get(at(cat), size, loopbackOwner, 'tile-1');
    const picture = shown(first);
    expect([picture.width, picture.height]).toEqual([256, 160]);
    // the decoder had the whole picture, as the server holds it
    expect(given).toEqual([bytes.length]);
    // looked at and read as a thumbnail on the browse lane, so a listing goes first
    expect(calls).toEqual(['browse thumbnail stat', 'browse thumbnail read']);
    // asked again, it is made from nothing more than a look at the file
    expect(await thumbnails.get(at(cat), size, loopbackOwner, 'tile-2')).toBe(first);
    expect(calls).toEqual([
      'browse thumbnail stat',
      'browse thumbnail read',
      'browse thumbnail stat',
    ]);
    expect(decode).toHaveBeenCalledOnce();
    expect(thumbnails.running).toBe(0);

    // a link to the picture has its thumbnail too
    const latest = path.join(folder, 'latest.png');
    await symlink('cat.png', latest);
    expect(shown(await thumbnails.get(at(latest), size, loopbackOwner))).toMatchObject({
      width: 256,
      height: 160,
    });
  }, 60_000);

  it('makes the thumbnail again once the picture changed on the server', async () => {
    const sky = path.join(folder, 'sky.png');
    await writeFile(sky, gradient(300, 600, 200));
    await utimes(sky, dated, dated);
    const { thumbnails, decode, at } = await thumbnailing();
    const before = shown(await thumbnails.get(at(sky), size, loopbackOwner));
    expect([before.width, before.height]).toEqual([128, 256]);
    // saved again on the server, wider than it is tall
    await writeFile(sky, gradient(800, 200, 10));
    await utimes(sky, dated + 60, dated + 60);
    const after = shown(await thumbnails.get(at(sky), size, loopbackOwner));
    expect([after.width, after.height]).toEqual([256, 64]);
    expect(decode).toHaveBeenCalledTimes(2);
  }, 60_000);

  it('reads nothing of a picture over 16 MB, and shows its icon', async () => {
    const huge = path.join(folder, 'huge.png');
    // a PNG's signature, then nothing: as large as the bound and a byte more, never read
    const handle = await open(huge, 'wx');
    try {
      await handle.write(gradient(2, 2, 0), 0, 8, 0);
      await handle.truncate(remoteLimits.thumbnailImageBytes + 1);
    } finally {
      await handle.close();
    }
    const { thumbnails, calls, decode, at } = await thumbnailing();
    expect(await thumbnails.get(at(huge), size, loopbackOwner)).toBe('');
    expect(calls).toEqual(['browse thumbnail stat']);
    expect(decode).not.toHaveBeenCalled();
  }, 60_000);

  it('gives a file that is not a picture no thumbnail', async () => {
    const notes = path.join(folder, 'notes.txt');
    await writeFile(notes, 'Not a picture.\n');
    // named as a picture, and text inside: the decoder refuses it
    const fake = path.join(folder, 'fake.png');
    await writeFile(fake, 'Not a picture either.\n');
    const { thumbnails, calls, decode, at } = await thumbnailing();
    expect(await thumbnails.get(at(notes), size, loopbackOwner)).toBe('');
    // a name that is no picture's is not read
    expect(calls).toEqual(['browse thumbnail stat']);
    expect(await thumbnails.get(at(fake), size, loopbackOwner)).toBe('');
    expect(decode).toHaveBeenCalledOnce();
    expect(calls).toEqual([
      'browse thumbnail stat',
      'browse thumbnail stat',
      'browse thumbnail read',
    ]);
    // a folder is no picture either, whatever its name
    await mkdir(path.join(folder, 'album.png'));
    expect(await thumbnails.get(at(path.join(folder, 'album.png')), size, loopbackOwner)).toBe('');
    expect(decode).toHaveBeenCalledOnce();
  }, 60_000);
});
