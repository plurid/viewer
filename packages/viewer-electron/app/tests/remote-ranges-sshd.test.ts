/**
 * Large server files read in the ranges their readers ask for, against a real OpenSSH server on
 * 127.0.0.1 (ADR 0023, package 6): a video over 64 MB opens without a byte of it read, each range
 * comes from the version the file had when it opened, and a file that changed or went is read no
 * more. Opt-in, as the other `sshd` tests: VIEWER_TEST_SSHD=1 starts a temporary server.
 */
import { mkdir, open, rename, utimes } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RemoteConnections } from '../src/desktop/remote/connections';
import { RemoteFiles } from '../src/desktop/remote/files';
import type { RemoteFileRanges } from '../src/desktop/remote/files';
import type { RemoteRangeFile } from '../src/desktop/remote/ranges';
import type { RemoteLane, RemotePrimitive } from '../src/desktop/remote/session';
import { remoteLimits } from '../src/domain/remote/limits';
import { connectLoopback } from './support/loopback-remote';
import type { LoopbackConnection } from './support/loopback-remote';
import { startLoopbackSSHD } from './support/loopback-sshd';
import type { LoopbackSSHD } from './support/loopback-sshd';
import { buildFakeSSH } from './support/remote-transport';

vi.mock('electron', () => ({ utilityProcess: { fork: vi.fn() } }));

const enabled = process.env.VIEWER_TEST_SSHD === '1' && process.platform === 'darwin';
const mib = 1024 * 1024;
const chunk = remoteLimits.previewRangeReadBytes;
// over the 64 MB a preview reads whole, and no whole number of range reads: the last one is short
const filmBytes = 72 * mib + 12_345;
// the second the test dates its files with, so the version a reader keeps is known
const dated = 1_700_000_000;

let sshd: LoopbackSSHD;
let worker: string;
/** The kept folder of the server's account where this file's files are. */
let folder: string;
let film: string;
const cleanups: (() => Promise<void>)[] = [];

/** Bytes `start` to `start + length` of the test's files: each 4-byte word holds its own index. */
function counted(start: number, length: number): Buffer {
  const first = Math.floor(start / 4);
  const words = Math.ceil((start + length) / 4) - first;
  const block = Buffer.alloc(words * 4);
  for (let index = 0; index < words; index++) block.writeUInt32BE(first + index, index * 4);
  return block.subarray(start - first * 4, start - first * 4 + length);
}

/** Writes `size` counted bytes a mebibyte at a time, so the file is never held whole. */
async function writeCounted(file: string, size: number): Promise<void> {
  const handle = await open(file, 'wx');
  try {
    for (let offset = 0; offset < size; offset += mib) {
      const piece = counted(offset, Math.min(mib, size - offset));
      await handle.write(piece, 0, piece.length, offset);
    }
  } finally {
    await handle.close();
  }
  await utimes(file, dated, dated);
}

/** What the server was asked, on which lane, and how many reads were under way at most. */
function watched(remote: RemoteConnections) {
  const asked: { lane: RemoteLane; request: RemotePrimitive }[] = [];
  let reading = 0;
  let most = 0;
  const perform: RemoteConnections['perform'] = async (
    id,
    lane,
    request,
    signal,
    thumbnail,
    progress,
  ) => {
    asked.push({ lane, request });
    const read = request.type === 'read';
    if (read) most = Math.max(most, ++reading);
    try {
      return await remote.perform(id, lane, request, signal, thumbnail, progress);
    } finally {
      if (read) reading--;
    }
  };
  return {
    remote: { perform },
    asked,
    reads: () => asked.filter((item) => item.request.type === 'read'),
    most: () => most,
  };
}

async function connected(): Promise<LoopbackConnection> {
  const connection = await connectLoopback(sshd, worker);
  cleanups.push(() => connection.remote.close());
  return connection;
}

async function ranged(files: RemoteFiles, location: string): Promise<RemoteFileRanges> {
  const opened = await files.open(location);
  if (!('ranges' in opened)) throw new Error('The file was read whole.');
  cleanups.push(async () => opened.ranges.close());
  return opened;
}

/**
 * Pulls a range's stream to its end, checking each piece against the file's bytes as it comes, and
 * answers the length of each piece. Nothing is held beyond the piece being checked.
 */
async function pull(ranges: RemoteRangeFile, start: number, end: number): Promise<number[]> {
  const reader = ranges.stream(start, end, new AbortController().signal).getReader();
  const pieces: number[] = [];
  let offset = start;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const piece = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    expect(Buffer.compare(piece, counted(offset, piece.length)), 'bytes at ' + offset).toBe(0);
    pieces.push(piece.length);
    offset += piece.length;
  }
  expect(offset).toBe(end + 1);
  return pieces;
}

describe.runIf(enabled)('large files read in ranges, against a loopback sshd', () => {
  beforeAll(async () => {
    ({ worker } = await buildFakeSSH());
    sshd = await startLoopbackSSHD({ tty: false });
    folder = path.join(sshd.home, 'ranges');
    await mkdir(folder);
    film = path.join(folder, 'film.mp4');
    await writeCounted(film, filmBytes);
  }, 120_000);

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await sshd?.stop();
  });

  it('opens a video over 64 MB for its reader without reading it, then reads each range asked for', async () => {
    const { remote, at } = await connected();
    const { remote: counting, asked, reads } = watched(remote);
    const { entry, ranges } = await ranged(new RemoteFiles({ remote: counting }), at(film));
    expect(entry).toMatchObject({ name: 'film.mp4', kind: 'file', size: filmBytes });
    expect(ranges.size).toBe(filmBytes);
    // it was looked at, and nothing of it read
    expect(asked.map((item) => `${item.lane} ${item.request.type}`)).toEqual(['browse stat']);

    const spans: [number, number][] = [
      // the head, as a video element asks for it first
      [0, 1024],
      // across two range reads' worth, starting inside a word
      [3 * mib - 7, 100_003],
      // one whole range read from the middle
      [40 * mib + 1, chunk],
      // the end of the file, shorter than a range read
      [filmBytes - 12_345, 12_345],
    ];
    for (const [start, length] of spans) {
      const bytes = await ranges.read(start, length);
      expect(bytes.length).toBe(length);
      expect(Buffer.compare(bytes, counted(start, length)), 'range at ' + start).toBe(0);
    }
    // one server read each, on the transfer lane, each held to the version the file opened with
    expect(reads()).toHaveLength(spans.length);
    for (const [index, item] of reads().entries()) {
      expect(item.lane).toBe('transfer');
      expect(item.request).toMatchObject({
        type: 'read',
        offset: BigInt(spans[index]![0]),
        length: spans[index]![1],
        version: { size: BigInt(filmBytes), mtime: dated },
      });
    }
  }, 120_000);

  it('reads the whole file one range at a time as its reader pulls, the last range short', async () => {
    const { remote, at } = await connected();
    const { remote: counting, reads } = watched(remote);
    const { ranges } = await ranged(new RemoteFiles({ remote: counting }), at(film));
    const reader = ranges.stream(0, filmBytes - 1, new AbortController().signal).getReader();
    const first = await reader.read();
    expect(first.value?.byteLength).toBe(chunk);
    await new Promise((resolve) => setTimeout(resolve, 50));
    // nothing is read ahead of the reader
    expect(reads()).toHaveLength(1);
    await reader.cancel();

    const pieces = await pull(ranges, 0, filmBytes - 1);
    expect(pieces).toHaveLength(Math.ceil(filmBytes / chunk));
    expect(pieces.slice(0, -1).every((length) => length === chunk)).toBe(true);
    expect(pieces.at(-1)).toBe(filmBytes % chunk);
    expect(reads()).toHaveLength(1 + pieces.length);
  }, 120_000);

  it('refuses a range past the end without asking the server, and ends a stream at the last byte', async () => {
    const { remote, at } = await connected();
    const { remote: counting, reads } = watched(remote);
    const { ranges } = await ranged(new RemoteFiles({ remote: counting }), at(film));
    const outside = {
      code: 'VIEWER_REMOTE_INVALID_REQUEST',
      message: 'Choose a range inside the file.',
    };
    await expect(ranges.read(filmBytes - 10, 20)).rejects.toMatchObject(outside);
    await expect(ranges.read(filmBytes, 1)).rejects.toMatchObject(outside);
    await expect(ranges.read(filmBytes + mib, 16)).rejects.toMatchObject(outside);
    // more than one server read's worth is not one range either
    await expect(ranges.read(0, chunk + 1)).rejects.toMatchObject(outside);
    expect(await ranges.read(filmBytes, 0)).toHaveLength(0);
    expect(reads()).toEqual([]);
    // a refused range ends nothing: the file still reads up to its last byte, and no further
    expect(ranges.finished).toBe(false);
    expect(await pull(ranges, filmBytes - 100, filmBytes - 1)).toEqual([100]);
    expect(reads()).toHaveLength(1);
  }, 60_000);

  it('serves two readers at once, each its own bytes, with both reads under way together', async () => {
    const { remote, at } = await connected();
    const { remote: counting, most } = watched(remote);
    const files = new RemoteFiles({ remote: counting });
    // two previews of the same video, one at its start and one far into it
    const [first, second] = [await ranged(files, at(film)), await ranged(files, at(film))];
    expect(files.rangedFiles).toBe(2);
    const [head, middle] = await Promise.all([
      pull(first.ranges, 0, 8 * mib - 1),
      pull(second.ranges, 40 * mib + 3, 48 * mib + 2),
    ]);
    expect(head).toEqual([chunk, chunk, chunk, chunk]);
    expect(middle).toEqual([chunk, chunk, chunk, chunk]);
    expect(most()).toBe(2);
    first.ranges.close();
    second.ranges.close();
    expect(files.rangedFiles).toBe(0);
  }, 120_000);

  it('reads no more of a file that changed on the server, and says so once', async () => {
    const { remote, at } = await connected();
    const { remote: counting, asked } = watched(remote);
    const file = path.join(folder, 'talk.pdf');
    await writeCounted(file, 6 * mib + 5);
    // past this bound a PDF is read in ranges; the app's is 64 MB
    const files = new RemoteFiles({ remote: counting, limitBytes: mib });
    const { ranges } = await ranged(files, at(file));
    const ended = vi.fn();
    ranges.ended(ended);
    expect(Buffer.compare(await ranges.read(0, 4096), counted(0, 4096))).toBe(0);

    // someone saves the file on the server: the same size, other bytes inside and a later time
    const handle = await open(file, 'r+');
    try {
      const saved = Buffer.from('saved again on the server');
      await handle.write(saved, 0, saved.length, mib);
    } finally {
      await handle.close();
    }
    await utimes(file, dated + 60, dated + 60);
    await expect(ranges.read(4096, 4096)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_CHANGED',
      message: 'The file changed on the server while Viewer read it.',
    });
    expect(ended).toHaveBeenCalledExactlyOnceWith('VIEWER_REMOTE_CHANGED');
    expect(ranges.finished).toBe(true);
    expect(files.rangedFiles).toBe(0);

    // dated as it was, it is still not read: the reader would join two versions
    await utimes(file, dated, dated);
    const before = asked.length;
    await expect(ranges.read(8192, 16)).rejects.toMatchObject({ code: 'VIEWER_REMOTE_CHANGED' });
    expect(asked.length).toBe(before);
    expect(ended).toHaveBeenCalledOnce();
  }, 60_000);

  it('reads no more of a file that is no longer on the server, and says so', async () => {
    const { remote, at } = await connected();
    const file = path.join(folder, 'song.mp3');
    await writeCounted(file, 2 * mib + 5);
    const files = new RemoteFiles({ remote, limitBytes: mib });
    const { ranges } = await ranged(files, at(file));
    const ended = vi.fn();
    ranges.ended(ended);
    expect(Buffer.compare(await ranges.read(0, 16), counted(0, 16))).toBe(0);
    // another program renames it on the server: to Viewer, the file has gone
    await rename(file, path.join(folder, 'song, renamed elsewhere.mp3'));
    await expect(ranges.read(16, 16)).rejects.toMatchObject({
      code: 'ENOENT',
      message: 'The file is no longer on the server.',
    });
    expect(ended).toHaveBeenCalledExactlyOnceWith('ENOENT');
    expect(files.rangedFiles).toBe(0);
  }, 60_000);

  it('stops reading when its server is disconnected, and says so', async () => {
    const { remote, id, at } = await connected();
    const files = new RemoteFiles({ remote, limitBytes: mib });
    // as the app wires it: Disconnect stops what previews read in ranges before the master closes
    remote.addQuiescer(async (connection) => files.quiesce(connection));
    const { ranges } = await ranged(files, at(film));
    const ended = vi.fn();
    ranges.ended(ended);
    expect(Buffer.compare(await ranges.read(5 * mib, 64), counted(5 * mib, 64))).toBe(0);
    await remote.disconnect(id);
    expect(ended).toHaveBeenCalledExactlyOnceWith('VIEWER_REMOTE_DISCONNECTED');
    await expect(ranges.read(0, 16)).rejects.toMatchObject({ code: 'VIEWER_REMOTE_DISCONNECTED' });
    expect(files.rangedFiles).toBe(0);
  }, 60_000);
});
