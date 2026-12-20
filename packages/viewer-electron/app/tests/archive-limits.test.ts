/**
 * The limits an archive meets in Viewer, in words: why one file inside stays closed, why Extract
 * Here leaves an archive alone, and how a part of a split archive or an encrypted list of files is
 * known from a name and a few header bytes.
 */
import { describe, expect, it } from 'vitest';
import {
  archiveHeadState,
  isRAR5,
  rarBlock,
  rarBlockTypes,
  rarFirstBlock,
  sevenZipHeader,
  sevenZipHeaderEncrypted,
} from '../src/domain/files/archive-headers';
import type { RarBlock } from '../src/domain/files/archive-headers';
import {
  archiveClosedReasons,
  closedEntryDetails,
  closedEntryLabels,
  closedEntryMessage,
  closedSummary,
  encryptedArchiveMessage,
  extractionRefusal,
  extractionRefusals,
  splitArchiveAdvice,
  splitArchiveMessage,
  splitArchivePart,
  splitArchivePartLabel,
} from '../src/domain/files/archive-limits';
import type { ArchiveClosed } from '../src/domain/files/archive-limits';
import { knownPreviewProblem } from '../src/domain/previews/reader-problem';
import { closedArchives } from './support/closed-archives';

const file = (closed?: ArchiveClosed) => ({ directory: false, ...(closed ? { closed } : {}) });
const folder = { directory: true };

/** Every block of a RAR 5 archive held in memory, as the desktop reader walks a file. */
function blocks(archive: Uint8Array): RarBlock[] {
  const found: RarBlock[] = [];
  let at = rarFirstBlock;
  while (at < archive.length) {
    const block = rarBlock(archive.subarray(at));
    if (!block || 'needed' in block) throw new Error('Not a block at ' + at);
    found.push(block);
    at += block.length;
  }
  return found;
}
const files = (archive: Uint8Array) => blocks(archive).flatMap((block) => block.file ?? []);

describe('a closed entry, in words', () => {
  it('has a row label and a sentence for every reason', () => {
    for (const reason of archiveClosedReasons) {
      expect(closedEntryLabels[reason]).toMatch(/^[A-Z][^.]+$/);
      expect(closedEntryDetails[reason]).toMatch(/^This entry .+\.$/);
      expect(extractionRefusals[reason]).toMatch(/ Nothing was extracted\.$/);
    }
    expect(closedEntryDetails.encrypted).toContain('does not ask for a password');
    expect(closedEntryDetails.size).toContain('32 MB');
  });

  it('says nothing above a list that opens in full', () => {
    expect(closedSummary([file(), file(), folder])).toBeUndefined();
    expect(closedSummary([])).toBeUndefined();
  });

  it('says an archive is encrypted when every file in it is, whatever its folders', () => {
    expect(closedSummary([folder, file('encrypted'), file('encrypted')])).toBe(
      'This archive is encrypted. Viewer does not ask for a password, so its files stay closed.',
    );
  });

  it('counts the encrypted files of an archive that also holds open ones', () => {
    expect(closedSummary([file(), file('encrypted')])).toBe(
      '1 of 2 files is encrypted. Viewer does not ask for a password, so it stays closed.',
    );
    expect(closedSummary([file(), file('encrypted'), file('encrypted')])).toBe(
      '2 of 3 files are encrypted. Viewer does not ask for a password, so they stay closed.',
    );
  });

  it('points at the rows for files closed by a reader’s limits', () => {
    expect(closedSummary([file(), file('size')])).toBe(
      '1 file is outside what Viewer reads: its row says why.',
    );
    expect(closedSummary([file('compression'), file('special'), file('encrypted')])).toBe(
      '1 of 3 files is encrypted. Viewer does not ask for a password, so it stays closed. 2 files are outside what Viewer reads: their rows say why.',
    );
  });

  it('refuses extraction by the first reason that applies, and not for folders', () => {
    expect(extractionRefusal([file(), folder])).toBeUndefined();
    expect(extractionRefusal([file('size'), file('encrypted')])).toBe(extractionRefusals.encrypted);
    expect(extractionRefusal([file('special'), file('compression')])).toBe(
      extractionRefusals.compression,
    );
    expect(extractionRefusal([file('size')])).toBe(extractionRefusals.size);
    expect(extractionRefusal([file('special')])).toBe(extractionRefusals.special);
    expect(extractionRefusal([{ directory: true, closed: 'encrypted' }])).toBeUndefined();
  });

  it('registers each sentence a preview can show, so it arrives as written', () => {
    for (const sentence of [
      ...Object.values(closedEntryDetails),
      closedEntryMessage,
      encryptedArchiveMessage,
      splitArchiveMessage,
    ])
      expect(knownPreviewProblem(new Error(sentence))).toBe(sentence);
  });
});

describe('a part of a split archive, by its name', () => {
  it.each([
    ['Survey.zip.001', 'Part 1 of a split ZIP archive'],
    ['Survey.7z.002', 'Part 2 of a split 7-Zip archive'],
    ['Survey.7Z.010', 'Part 10 of a split 7-Zip archive'],
    ['Survey.rar.003', 'Part 3 of a split RAR archive'],
    ['Survey.tar.gz.004', 'Part 4 of a split archive'],
    ['Survey.tar.0001', 'Part 1 of a split archive'],
    ['Survey.z01', 'Part 1 of a split ZIP archive'],
    ['Survey.Z12', 'Part 12 of a split ZIP archive'],
  ])('%s is %s', (name, label) => {
    expect(splitArchivePartLabel(splitArchivePart(name)!)).toBe(label);
  });

  it.each([
    'Survey.zip',
    'Survey.7z',
    'Survey.rar',
    'Survey.001',
    'Survey.txt.001',
    'Survey.zip.01',
    'Survey.zip.00001',
    'Survey.z1',
    'Survey.zip.001.txt',
    'z01',
    // a RAR volume is known by its bytes: a whole archive can carry such a name
    'Survey.part1.rar',
    'Survey.r00',
  ])('%s alone is not one', (name) => {
    expect(splitArchivePart(name)).toBeUndefined();
  });

  it('numbers a RAR volume by its name once its bytes say it is one', () => {
    const volume = closedArchives.rarSecondVolume;
    expect(splitArchivePart('Survey.part2.rar', volume)).toEqual({ format: 'RAR', part: 2 });
    expect(splitArchivePart('Survey.PART12.RAR', volume)).toEqual({ format: 'RAR', part: 12 });
    // the older names: Survey.rar is the first, Survey.r00 the second
    expect(splitArchivePart('Survey.r00', volume)).toEqual({ format: 'RAR', part: 2 });
    expect(splitArchivePart('Survey.r07', volume)).toEqual({ format: 'RAR', part: 9 });
    expect(splitArchivePart('Survey.rar', volume)).toBeUndefined();
    expect(splitArchivePart('Survey.part2.rar', closedArchives.rarOpen)).toBeUndefined();
    expect(splitArchivePart('Survey.r00', new Uint8Array([1, 2, 3, 4]))).toBeUndefined();
  });

  it('labels a part whose name gives no number, and says what opens it', () => {
    expect(splitArchivePartLabel({ format: 'RAR' })).toBe('Part of a split RAR archive');
    expect(splitArchivePartLabel({ format: 'archive' })).toBe('Part of a split archive');
    expect(splitArchiveAdvice).toContain('from its first part');
  });
});

describe('what the first bytes of an archive say', () => {
  it('knows the first part of a split ZIP by its spanning mark', () => {
    expect(archiveHeadState(Buffer.from('PK\x07\x08PK\x03\x04', 'latin1'))).toBe('split');
    expect(archiveHeadState(Buffer.from('PK\x03\x04', 'latin1'))).toBeUndefined();
    expect(archiveHeadState(Buffer.from('PK\x07', 'latin1'))).toBeUndefined();
  });

  it('knows a RAR 5 volume, first or later, from a whole archive', () => {
    expect(archiveHeadState(closedArchives.rarFirstVolume)).toBe('split');
    expect(archiveHeadState(closedArchives.rarSecondVolume)).toBe('split');
    expect(archiveHeadState(closedArchives.rarOpen)).toBeUndefined();
    expect(archiveHeadState(closedArchives.rar)).toBeUndefined();
  });

  it('knows RAR 5 headers encrypted with the files', () => {
    expect(archiveHeadState(closedArchives.rarHeaders.subarray(0, 64))).toBe('encrypted');
  });

  it('reads the flags of a RAR 4 main header', () => {
    const head = (flags: number) =>
      Buffer.from([
        0x52,
        0x61,
        0x72,
        0x21,
        0x1a,
        0x07,
        0x00,
        0xcf,
        0x90,
        0x73,
        flags,
        flags >> 8,
        13,
        0,
      ]);
    expect(archiveHeadState(head(0x0000))).toBeUndefined();
    expect(archiveHeadState(head(0x0001))).toBe('split');
    expect(archiveHeadState(head(0x0101))).toBe('split');
    expect(archiveHeadState(head(0x0080))).toBe('encrypted');
    // another block where the main header belongs
    const other = head(0x0001);
    other[9] = 0x74;
    expect(archiveHeadState(other)).toBeUndefined();
  });

  it('says nothing for bytes that end early or are not an archive', () => {
    for (const whole of [closedArchives.rarFirstVolume, closedArchives.rarHeaders]) {
      for (let length = 0; length < 13; length++)
        expect(archiveHeadState(whole.subarray(0, length))).toBeUndefined();
    }
    expect(archiveHeadState(new Uint8Array(64))).toBeUndefined();
    expect(
      archiveHeadState(Buffer.from('Rar!\x1a\x07\x01\x00' + '\xff'.repeat(40), 'latin1')),
    ).toBeUndefined();
  });
});

describe('the blocks of a RAR 5 archive', () => {
  it('names each file and says which a password closes', () => {
    expect(isRAR5(closedArchives.rar)).toBe(true);
    expect(isRAR5(closedArchives.zip)).toBe(false);
    expect(files(closedArchives.rarOpen)).toEqual([
      { name: 'a.txt', directory: false, encrypted: false },
      { name: 'b.txt', directory: false, encrypted: false },
    ]);
    expect(files(closedArchives.rar)).toEqual([
      { name: 'a.txt', directory: false, encrypted: true },
      { name: 'b.txt', directory: false, encrypted: true },
    ]);
    expect(files(closedArchives.rarMixed)).toEqual([
      { name: 'a.txt', directory: false, encrypted: false },
      { name: 'b.txt', directory: false, encrypted: true },
    ]);
  });

  it('walks from the main header to the end of the archive, block by block', () => {
    const types = blocks(closedArchives.rarMixed).map((block) => block.type);
    expect(types).toEqual([
      rarBlockTypes.main,
      rarBlockTypes.file,
      rarBlockTypes.file,
      rarBlockTypes.end,
    ]);
    expect(blocks(closedArchives.rarOpen)[0]).toMatchObject({ volume: false });
  });

  it('asks for the rest of a header the bytes cut short', () => {
    const start = closedArchives.rar.subarray(rarFirstBlock);
    const main = rarBlock(start) as RarBlock;
    const second = start.subarray(main.length);
    const whole = rarBlock(second) as RarBlock;
    expect(whole.file?.name).toBe('a.txt');
    const short = rarBlock(second.subarray(0, 20));
    expect(short).toEqual({ needed: expect.any(Number) });
    const needed = (short as { needed: number }).needed;
    expect(needed).toBeGreaterThan(20);
    expect(needed).toBeLessThanOrEqual(whole.length);
    expect(rarBlock(second.subarray(0, needed))).toEqual(whole);
  });

  it('takes nothing from bytes that are not a block', () => {
    expect(rarBlock(new Uint8Array(0))).toBeUndefined();
    expect(rarBlock(new Uint8Array(64))).toBeUndefined();
    // a header size past the 2 MB a header may take
    expect(rarBlock(Buffer.from('00000000ffffff7f0100', 'hex'))).toBeUndefined();
    // a file header whose name runs past its header
    const start = closedArchives.rarOpen.subarray(rarFirstBlock);
    const second = Buffer.from(start.subarray((rarBlock(start) as RarBlock).length));
    const name = second.indexOf('a.txt');
    second[name - 1] = 0x7f;
    expect(rarBlock(second)).toBeUndefined();
  });

  it('never throws on a damaged archive, whatever byte is changed or wherever it ends', () => {
    const walk = (archive: Uint8Array) => {
      let at = rarFirstBlock;
      for (let count = 0; count < 100 && at < archive.length; count++) {
        const block = rarBlock(archive.subarray(at));
        if (!block || 'needed' in block) return;
        expect(block.length).toBeGreaterThan(0);
        at += block.length;
      }
    };
    const whole = closedArchives.rarMixed;
    for (let length = 0; length <= whole.length; length++) walk(whole.subarray(0, length));
    for (let at = rarFirstBlock; at < whole.length; at++) {
      for (const value of [0x00, 0x7f, 0x80, 0xff]) {
        const damaged = Buffer.from(whole);
        damaged[at] = value;
        walk(damaged);
      }
    }
  });
});

describe('the list of files of a 7-Zip archive', () => {
  const list = (archive: Buffer) => {
    const header = sevenZipHeader(archive.subarray(0, 64), archive.length)!;
    return archive.subarray(header.at, header.at + header.length);
  };

  it('is found from the first 32 bytes, inside the file', () => {
    const archive = closedArchives.sevenZip;
    const header = sevenZipHeader(archive.subarray(0, 32), archive.length)!;
    expect(header.at + header.length).toBe(archive.length);
    expect(sevenZipHeader(archive.subarray(0, 31), archive.length)).toBeUndefined();
    expect(sevenZipHeader(archive.subarray(0, 32), archive.length - 1)).toBeUndefined();
    expect(sevenZipHeader(closedArchives.zip.subarray(0, 32), 400)).toBeUndefined();
    const far = Buffer.from(archive.subarray(0, 32));
    far.writeBigUInt64LE(2n ** 62n, 12);
    expect(sevenZipHeader(far, archive.length)).toBeUndefined();
  });

  it('is encrypted when the AES coder packs it, not when only the files are', () => {
    expect(sevenZipHeaderEncrypted(list(closedArchives.sevenZipHeaders))).toBe(true);
    expect(sevenZipHeaderEncrypted(list(closedArchives.sevenZip))).toBe(false);
    // the coder's bytes in a plain list, such as in a file name, mean nothing
    expect(sevenZipHeaderEncrypted(Buffer.from([0x01, 0x06, 0xf1, 0x07, 0x01]))).toBe(false);
    expect(sevenZipHeaderEncrypted(new Uint8Array(0))).toBe(false);
  });
});
