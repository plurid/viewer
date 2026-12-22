/** Archives in several files, lone compressed files, and files added to an archive. */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { gzipSync, zstdCompressSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ArchiveWork } from '@/desktop/operations/archive-jobs';
import { addToArchive, createArchive, extractArchive } from '@/desktop/operations/archive-jobs';
import { SevenZip } from '@/desktop/operations/seven-zip';
import { archiveFiles } from '@/desktop/operations/split-parts';
import { splitArchive, splitPartName, wholeArchiveName } from '@/domain/files/split-archives';
import { extractedName } from '@/domain/operations/extract';
import { temporaryRoot, trashTemporary } from '@tools/temporary';
import { rarVolumes } from './support/rar-volumes';

describe('the parts of an archive, by their names', () => {
  const folder = [
    'Trip.7z.002',
    'Trip.7z.001',
    'trip.7z.003',
    'Trip.z02',
    'Trip.zip',
    'Trip.z01',
    'Trip.part2.rar',
    'Trip.part1.rar',
    'Trip.r00',
    'Trip.rar',
    'Trips.7z.004',
    'Trip.txt',
  ];
  it.each([
    ['Trip.7z.002', 'Trip.7z.001', ['Trip.7z.001', 'Trip.7z.002', 'trip.7z.003']],
    ['Trip.zip', 'Trip.zip', ['Trip.z01', 'Trip.z02', 'Trip.zip']],
    ['Trip.z02', 'Trip.zip', ['Trip.z01', 'Trip.z02', 'Trip.zip']],
    ['Trip.part2.rar', 'Trip.part1.rar', ['Trip.part1.rar', 'Trip.part2.rar']],
    ['Trip.r00', 'Trip.rar', ['Trip.rar', 'Trip.r00']],
  ])('finds those of %s', (name, first, parts) => {
    expect(splitArchive(name, folder)).toEqual({ first, parts });
  });

  it.each([
    [['a.7z.002', 'a.7z.003'], 'a.7z.001'],
    [['a.7z.001', 'a.7z.003'], 'a.7z.002'],
    [['a.z01', 'a.z03', 'a.zip'], 'a.z02'],
    [['a.z01', 'a.z02'], 'a.zip'],
    [['a.zip'], 'a.z01'],
    [['a.part01.rar', 'a.part03.rar'], 'a.part02.rar'],
    [['a.r00', 'a.r01'], 'a.rar'],
    [['a.rar', 'a.r01'], 'a.r00'],
  ])('of %j misses %s', (names, missing) => {
    expect(splitArchive(names[0]!, names)?.missing).toBe(missing);
  });

  it('are named after the archive', () => {
    for (const name of ['Trip.7z.002', 'Trip.z01', 'Trip.part12.rar', 'Trip.r07', 'Trip.zip'])
      expect(extractedName(name), name).toEqual({ name: 'Trip', folder: true });
    expect(wholeArchiveName('Trip.tar.gz.003')).toBe('Trip.tar.gz');
    expect(extractedName('Trip.tar.gz.003')).toEqual({ name: 'Trip', folder: true });
    expect(extractedName('notes.txt.gz')).toEqual({ name: 'notes.txt', folder: false });
    expect(splitPartName('Trip.zip')).toBe(false);
    expect(splitPartName('Trip.z01')).toBe(true);
    expect(splitArchive('Trip.txt', folder)).toBeUndefined();
  });
});

const run = promisify(execFile);
const engine = new SevenZip(
  path.resolve(`assets/viewer-7zip-v1-darwin-${process.arch}/viewer-7zip`),
);
const signal = new AbortController().signal;
const work = (): ArchiveWork => ({
  signal,
  engine,
  access: async () => {},
  progress: () => {},
});

describe.runIf(process.platform === 'darwin')('with the bundled 7-Zip', () => {
  let root: string;
  let made: string;
  // no format makes it smaller, so every archive of it has several parts
  const data = randomBytes(150_000);
  beforeEach(async () => {
    root = await temporaryRoot('viewer-split-');
    made = path.join(root, 'Excursie');
    await mkdir(made);
    await writeFile(path.join(made, 'poză.bin'), data);
    await writeFile(path.join(made, 'note.txt'), 'nisip');
  });
  afterEach(async () => {
    await trashTemporary(root);
  });
  async function saved(name: string, bytes: Uint8Array): Promise<string> {
    const file = path.join(root, name);
    await writeFile(file, bytes);
    return file;
  }
  /** Cuts a whole archive into numbered parts and gives their paths. */
  async function cut(name: string): Promise<string[]> {
    const whole = await readFile(path.join(root, name));
    const parts: string[] = [];
    for (let at = 0; at < whole.length; at += 64_000)
      parts.push(
        await saved(
          `Parts ${name}.${String(parts.length + 1).padStart(3, '0')}`,
          whole.subarray(at, at + 64_000),
        ),
      );
    return parts;
  }
  const out = () => path.join(root, 'out');

  it.each(['zip', '7z', 'tar.gz'] as const)('joins a %s cut by size', async (format) => {
    const whole = path.join(root, 'whole.' + format);
    await createArchive([made], whole, work(), { format });
    const parts = await cut('whole.' + format);
    expect(parts.length).toBeGreaterThan(2);
    // from any of its parts
    await extractArchive(parts[1]!, out(), work());
    expect(await readFile(path.join(out(), 'poză.bin'))).toEqual(data);
    expect(await readFile(path.join(out(), 'note.txt'), 'utf8')).toBe('nisip');
  });

  it('joins a ZIP that zip split', async () => {
    await run('/usr/bin/zip', ['-q', '-s', '64k', '-r', 'old.zip', 'Excursie'], { cwd: root });
    expect((await readdir(root)).filter((name) => /^old\.z\d+$/.test(name)).length).toBe(2);
    await extractArchive(path.join(root, 'old.z02'), out(), work());
    expect(await readFile(path.join(out(), 'poză.bin'))).toEqual(data);
  });

  it.each([
    ['Excursie.part1.rar', 'Excursie.part2.rar', 'Excursie.part3.rar'],
    ['Excursie.rar', 'Excursie.r00', 'Excursie.r01'],
  ])('joins the RAR volumes %s, %s and %s', async (...names) => {
    const volumes = rarVolumes('poză.bin', data, 3);
    for (const [index, name] of names.entries()) await saved(name, volumes[index]!);
    await extractArchive(path.join(root, names[2]!), out(), work());
    expect(await readFile(path.join(out(), 'poză.bin'))).toEqual(data);
  });

  it('asks the password of a split archive, from any part', async () => {
    await createArchive([made], path.join(root, 'a.7z'), work(), {
      format: '7z',
      password: 'țară',
    });
    const parts = await cut('a.7z');
    const archive = await archiveFiles(parts[1]!, async () => {});
    expect(archive.first).toBe(parts[0]);
    expect(await engine.locked(archive, signal)).toBe(true);
    expect(await engine.opens(archive, 'nu', signal)).toBe(false);
    expect(await engine.opens(archive, 'țară', signal)).toBe(true);
    await extractArchive(parts[1]!, out(), work(), 'țară');
    expect(await readFile(path.join(out(), 'poză.bin'))).toEqual(data);
  });

  it('names a missing part, refuses a link, and extracts nothing of a cut short one', async () => {
    await createArchive([made], path.join(root, 'a.7z'), work(), { format: '7z' });
    const parts = await cut('a.7z');
    const other = path.join(root, 'other');
    await mkdir(other);
    const copy = async (index: number) =>
      writeFile(path.join(other, path.basename(parts[index]!)), await readFile(parts[index]!));
    await copy(0);
    await copy(2);
    const first = path.join(other, path.basename(parts[0]!));
    await expect(extractArchive(first, out(), work())).rejects.toThrow(
      '“Parts a.7z.002” is missing',
    );
    await symlink(parts[1]!, path.join(other, path.basename(parts[1]!)));
    await expect(extractArchive(first, out(), work())).rejects.toThrow('is a link');
    // the last part gone has no gap to show it
    const short = path.join(root, 'short');
    await mkdir(short);
    for (const index of [0, 1])
      await writeFile(path.join(short, `b.7z.00${index + 1}`), await readFile(parts[index]!));
    await expect(extractArchive(path.join(short, 'b.7z.001'), out(), work())).rejects.toThrow(
      'incomplete',
    );
    expect(await readdir(root)).not.toContain('out');
  });

  it('extracts the file a compressed file holds', async () => {
    const text = 'valuri '.repeat(400_000);
    const progress: number[] = [];
    for (const [name, bytes] of [
      ['note.txt.gz', gzipSync(text)],
      ['note.txt.zst', zstdCompressSync(text)],
    ] as const) {
      const target = path.join(root, name + ' out');
      await extractArchive(await saved(name, bytes), target, {
        ...work(),
        progress: (_file, done) => progress.push(done),
      });
      expect(await readFile(target, 'utf8')).toBe(text);
    }
    expect(progress.at(-1)).toBe(text.length);
    const broken = gzipSync(text);
    broken.writeUInt32LE(7, broken.length - 8);
    await expect(
      extractArchive(await saved('broken.txt.gz', broken), out(), work()),
    ).rejects.toThrow('damaged');
    // an archive under such a name holds several files, not one
    await createArchive([made], path.join(root, 'a.zip'), work());
    const disguised = await saved('a.txt.gz', await readFile(path.join(root, 'a.zip')));
    await expect(extractArchive(disguised, path.join(root, 'disguised'), work())).rejects.toThrow(
      'damaged',
    );
  });

  it('packs several selected items into one archive', async () => {
    const more = [
      await saved('unu.txt', Buffer.from('1')),
      await saved('doi.txt', Buffer.from('2')),
    ];
    for (const format of ['7z', 'tar.gz'] as const) {
      const archive = path.join(root, 'many.' + format);
      await createArchive([made, ...more], archive, work(), { format });
      const items = await engine.list(archive, undefined, signal);
      expect(items.map((item) => item.name)).toEqual(
        expect.arrayContaining(['Excursie/note.txt', 'unu.txt', 'doi.txt']),
      );
    }
  });

  it.each(['zip', '7z'] as const)('adds files to a %s beside the ones it has', async (format) => {
    const archive = path.join(root, 'a.' + format);
    await createArchive([made], archive, work(), { format });
    const before = await readFile(archive);
    const note = await saved('nou.txt', Buffer.from('nou'));
    // the same folder again, with one file changed: it takes the other's place
    await writeFile(path.join(made, 'note.txt'), 'pietriș');
    const target = path.join(root, 'added.' + format);
    await addToArchive([note, made], archive, target, work());
    expect(await readFile(archive)).toEqual(before);
    await extractArchive(target, out(), work());
    expect((await readdir(out(), { recursive: true })).sort()).toEqual([
      'Excursie',
      'Excursie/note.txt',
      'Excursie/poză.bin',
      'nou.txt',
    ]);
    expect(await readFile(path.join(out(), 'Excursie/note.txt'), 'utf8')).toBe('pietriș');
    expect(await readFile(path.join(out(), 'Excursie/poză.bin'))).toEqual(data);
  });

  it('adds nothing to a protected or a split archive, nor a name that differs in case', async () => {
    const note = await saved('NOTE.txt', Buffer.from('nou'));
    const locked = path.join(root, 'locked.7z');
    await createArchive([made], locked, work(), { format: '7z', password: 'x' });
    await expect(addToArchive([note], locked, path.join(root, 'b.7z'), work())).rejects.toThrow(
      'protected by a password',
    );
    await run('/usr/bin/zip', ['-q', '-s', '64k', '-r', 'old.zip', 'Excursie'], { cwd: root });
    await expect(
      addToArchive([note], path.join(root, 'old.zip'), path.join(root, 'c.zip'), work()),
    ).rejects.toThrow('split archive');
    const plain = path.join(root, 'plain.zip');
    await createArchive([path.join(made, 'note.txt')], plain, work());
    await expect(addToArchive([note], plain, path.join(root, 'd.zip'), work())).rejects.toThrow(
      'other capitals',
    );
    await expect(
      addToArchive([note], await saved('a.tar', Buffer.alloc(1024)), out(), work()),
    ).rejects.toThrow('ZIP or a 7-Zip');
  });
});
