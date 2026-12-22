/**
 * An archive Viewer cannot open in full says why, at each place a person meets it: the list of
 * its files, one file read from it, and Extract Here. The samples are real archives closed with a
 * password, and the first bytes of a split one.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lstat, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { extractArchive } from '@/desktop/operations/archive-jobs';
import type { ArchiveWork } from '@/desktop/operations/archive-jobs';
import { SevenZip } from '@/desktop/operations/seven-zip';
import { Archives } from '@/desktop/previews/archives';
import {
  closedEntryDetails,
  closedEntryMessage,
  encryptedArchiveMessage,
  extractionRefusals,
  splitArchiveMessage,
} from '@/domain/files/archive-limits';
import { temporaryRoot, trashTemporary } from '@tools/temporary';
import { closedArchives, zipEndOnDisk } from './support/closed-archives';

let root: string;
beforeEach(async () => {
  root = await temporaryRoot('viewer-archive-closed-');
});
afterEach(async () => {
  await trashTemporary(root);
});
/** No 7-Zip, as on other systems: these are the limits of Viewer's own readers. */
const engine = new SevenZip('/missing');
const work = (): ArchiveWork => ({
  engine,
  signal: new AbortController().signal,
  access: async () => {},
  progress: () => {},
});
async function saved(name: string, bytes: Uint8Array): Promise<string> {
  const file = path.join(root, name);
  await writeFile(file, bytes);
  return file;
}
/** A ZIP of `a.txt` and `b.txt` whose second entry's directory record is changed. */
function zipWith(change: (record: Buffer) => void): Buffer {
  const data = Buffer.from(zipSync({ 'a.txt': strToU8('alpha text\n'), 'b.txt': strToU8('beta') }));
  const first = data.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  const second = data.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), first + 4);
  change(data.subarray(second));
  return data;
}
function tarEntry(name: string, value: Buffer, type = '0'): Buffer {
  const header = Buffer.alloc(512);
  header.write(name);
  header.write('0000644\0', 100);
  header.write(value.length.toString(8).padStart(11, '0') + '\0', 124);
  header.fill(32, 148, 156);
  header.write(type, 156);
  header.write('ustar\0', 257);
  header.write(
    header
      .reduce((sum, byte) => sum + byte, 0)
      .toString(8)
      .padStart(6, '0') + '\0 ',
    148,
  );
  return Buffer.concat([header, value, Buffer.alloc((512 - (value.length % 512)) % 512)]);
}
const open = (name: string, size: number) => ({
  name,
  size,
  directory: false,
  previewable: true,
});
const closed = (name: string, size: number, reason: string) => ({
  name,
  size,
  directory: false,
  previewable: false,
  closed: reason,
});
async function nothingExtracted(file: string, refusal: string) {
  const target = path.join(root, 'out');
  await expect(extractArchive(file, target, work())).rejects.toThrow(refusal);
  await expect(lstat(target)).rejects.toMatchObject({ code: 'ENOENT' });
}

describe('an encrypted file inside an archive', () => {
  it.each([
    ['ZIP', 'Locked.zip', closedArchives.zip],
    ['7-Zip', 'Locked.7z', closedArchives.sevenZip],
    ['RAR 5', 'Locked.rar', closedArchives.rar],
  ] as const)(
    'is listed by name in a %s, marked encrypted, and stays closed',
    async (_, name, bytes) => {
      const file = await saved(name, bytes);
      const archives = new Archives();
      expect((await archives.list(file)).entries).toEqual([
        closed('a.txt', 11, 'encrypted'),
        closed('b.txt', 10, 'encrypted'),
      ]);
      await expect(archives.read(file, 'a.txt')).rejects.toThrow(closedEntryDetails.encrypted);
      expect(await readdir(root)).toEqual([name]);
    },
  );

  it.each([
    ['ZIP', 'Part locked.zip', closedArchives.zipMixed],
    ['RAR 5', 'Part locked.rar', closedArchives.rarMixed],
  ] as const)('leaves the other files of a %s open', async (_, name, bytes) => {
    const file = await saved(name, bytes);
    const archives = new Archives();
    expect((await archives.list(file)).entries).toEqual([
      open('a.txt', 11),
      closed('b.txt', 10, 'encrypted'),
    ]);
    expect((await archives.read(file, 'a.txt')).toString()).toBe('alpha text\n');
    await expect(archives.read(file, 'b.txt')).rejects.toThrow(closedEntryDetails.encrypted);
  });

  it('is not marked in a RAR 5 archive without a password', async () => {
    const file = await saved('Open.rar', closedArchives.rarOpen);
    const archives = new Archives();
    expect((await archives.list(file)).entries).toEqual([open('a.txt', 11), open('b.txt', 10)]);
    expect((await archives.read(file, 'b.txt')).toString()).toBe('beta text\n');
  });

  it('counts as encrypted under AES and strong encryption too', async () => {
    // WinZip AES: method 99. Strong encryption: flag bit 6.
    const aes = await saved(
      'AES.zip',
      zipWith((record) => record.writeUInt16LE(99, 10)),
    );
    const strong = await saved(
      'Strong.zip',
      zipWith((record) => record.writeUInt16LE(record.readUInt16LE(8) | 0x40, 8)),
    );
    for (const file of [aes, strong])
      expect((await new Archives().list(file)).entries).toEqual([
        open('a.txt', 11),
        closed('b.txt', 4, 'encrypted'),
      ]);
  });

  it('stops Extract Here before anything is written', async () => {
    await nothingExtracted(
      await saved('Locked.zip', closedArchives.zip),
      extractionRefusals.encrypted,
    );
    await nothingExtracted(
      await saved('Part locked.zip', closedArchives.zipMixed),
      extractionRefusals.encrypted,
    );
  });
});

describe('a file closed by a reader’s limits', () => {
  it('says a ZIP entry uses a compression Viewer does not read', async () => {
    // bzip2: method 12
    const file = await saved(
      'Packed.zip',
      zipWith((record) => record.writeUInt16LE(12, 10)),
    );
    const archives = new Archives();
    expect((await archives.list(file)).entries).toEqual([
      open('a.txt', 11),
      closed('b.txt', 4, 'compression'),
    ]);
    await expect(archives.read(file, 'b.txt')).rejects.toThrow(closedEntryDetails.compression);
    await nothingExtracted(file, extractionRefusals.compression);
  });

  it('says a ZIP entry is larger than a reader takes', async () => {
    const file = await saved(
      'Large.zip',
      zipWith((record) => record.writeUInt32LE(32_000_001, 24)),
    );
    const archives = new Archives();
    expect((await archives.list(file)).entries).toEqual([
      open('a.txt', 11),
      closed('b.txt', 32_000_001, 'size'),
    ]);
    await expect(archives.read(file, 'b.txt')).rejects.toThrow(closedEntryDetails.size);
    await nothingExtracted(file, extractionRefusals.size);
  });

  it('says a TAR entry is a link', async () => {
    const file = await saved(
      'Mixed.tar',
      Buffer.concat([
        tarEntry('notes.txt', Buffer.from('notes')),
        tarEntry('shortcut', Buffer.alloc(0), '2'),
        Buffer.alloc(1024),
      ]),
    );
    const archives = new Archives();
    expect((await archives.list(file)).entries).toEqual([
      open('notes.txt', 5),
      closed('shortcut', 0, 'special'),
    ]);
    await expect(archives.read(file, 'shortcut')).rejects.toThrow(closedEntryDetails.special);
    expect((await archives.read(file, 'notes.txt')).toString()).toBe('notes');
  });

  it('gives no reason for a folder or a name the archive does not hold', async () => {
    const file = await saved(
      'Plain.zip',
      zipSync({ 'folder/': new Uint8Array(0), 'folder/a.txt': strToU8('alpha') }),
    );
    const archives = new Archives();
    expect((await archives.list(file)).entries).toEqual([
      { name: 'folder/', size: 0, directory: true, previewable: false },
      open('folder/a.txt', 5),
    ]);
    await expect(archives.read(file, 'folder/')).rejects.toThrow(closedEntryMessage);
    await expect(archives.read(file, 'missing.txt')).rejects.toThrow(closedEntryMessage);
  });
});

describe('an archive whose list of files is encrypted', () => {
  it.each([
    ['7-Zip', 'Sealed.7z', closedArchives.sevenZipHeaders],
    ['RAR 5', 'Sealed.rar', closedArchives.rarHeaders],
  ] as const)('says so for a %s, in place of a list', async (_, name, bytes) => {
    const file = await saved(name, bytes);
    const archives = new Archives();
    await expect(archives.list(file)).rejects.toThrow(encryptedArchiveMessage);
    await expect(archives.read(file, 'a.txt')).rejects.toThrow(encryptedArchiveMessage);
    await nothingExtracted(file, encryptedArchiveMessage);
  });
});

describe('one part of a split archive', () => {
  const zipStart = Buffer.from(zipSync({ 'a.txt': strToU8('alpha') })).subarray(0, 30);
  it.each([
    // the first part of a split ZIP: the spanning mark, then its first entry
    ['Survey.z01', Buffer.concat([Buffer.from('PK\x07\x08', 'latin1'), zipStart])],
    // a middle part holds data alone
    ['Survey.z02', Buffer.from('data in the middle of an entry')],
    // the last part: data, then an end record that counts the parts before it
    ['Survey.zip', Buffer.concat([Buffer.from('the end of an entry'), zipEndOnDisk(4)])],
    // a last part that happens to open like an entry: its end record still counts the parts
    ['Tail.zip', Buffer.concat([zipStart, zipEndOnDisk(2)])],
    // parts cut by size, named with a number after the archive's own extension
    ['Survey.zip.001', zipStart],
    ['Survey.7z.001', closedArchives.sevenZip.subarray(0, 64)],
    ['Survey.7z.002', Buffer.from('data in the middle of an entry')],
    // RAR volumes, by their bytes, under either naming and under a whole archive's name
    ['Survey.part1.rar', closedArchives.rarFirstVolume],
    ['Survey.part2.rar', closedArchives.rarSecondVolume],
    ['Survey.rar', closedArchives.rarFirstVolume],
    ['Survey.r00', closedArchives.rarSecondVolume],
  ] as const)('%s says it is one, wherever it is asked', async (name, bytes) => {
    const file = await saved(name, bytes);
    const archives = new Archives();
    await expect(archives.list(file)).rejects.toThrow(splitArchiveMessage);
    await expect(archives.read(file, 'a.txt')).rejects.toThrow(splitArchiveMessage);
    await nothingExtracted(file, splitArchiveMessage);
  });

  it('is not taken for one by a volume’s name alone', async () => {
    const file = await saved('Whole.part1.rar', closedArchives.rarOpen);
    expect((await new Archives().list(file)).entries).toEqual([
      open('a.txt', 11),
      open('b.txt', 10),
    ]);
  });

  it('leaves a whole ZIP and a whole TAR as they were', async () => {
    const zip = await saved('Whole.zip', zipSync({ 'a.txt': strToU8('alpha') }));
    const tar = await saved(
      'Whole.tar',
      Buffer.concat([tarEntry('a.txt', Buffer.from('alpha')), Buffer.alloc(1024)]),
    );
    // a TAR whose last file is itself a whole ZIP, with nothing after it
    const holding = await saved(
      'Holding.tar',
      tarEntry('inner.zip', Buffer.from(zipSync({ 'a.txt': strToU8('alpha') }))),
    );
    const archives = new Archives();
    expect((await archives.list(zip)).entries).toEqual([open('a.txt', 5)]);
    expect((await archives.list(tar)).entries).toEqual([open('a.txt', 5)]);
    expect((await archives.list(holding)).entries.map((entry) => entry.name)).toEqual([
      'inner.zip',
    ]);
  });
});
