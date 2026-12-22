/**
 * Archives made and extracted with the bundled 7-Zip: every format there and back, archives other
 * programs locked, and what an archive may not do: write outside its folder, bring a link, or
 * claim other contents than it lists. The program itself never writes when it extracts.
 */
import { execFile } from 'node:child_process';
import { chmod, lstat, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ArchiveWork } from '@/desktop/operations/archive-jobs';
import { createArchive, extractArchive } from '@/desktop/operations/archive-jobs';
import { ArchivePasswords } from '@/desktop/operations/archive-passwords';
import { packedItems, SevenZip } from '@/desktop/operations/seven-zip';
import { extractionRefusals, splitArchiveMessage } from '@/domain/files/archive-limits';
import type { ArchiveFormat } from '@/domain/operations/archives';
import {
  archiveFileName,
  archiveLockedMessage,
  archivePasswordProblem,
  archiveWrongPasswordMessage,
} from '@/domain/operations/archives';
import { temporaryRoot, trashTemporary } from '@tools/temporary';
import { closedArchives, zipEndOnDisk } from './support/closed-archives';

const run = promisify(execFile);
const engine = new SevenZip(
  path.resolve(`assets/viewer-7zip-v1-darwin-${process.arch}/viewer-7zip`),
);
const signal = new AbortController().signal;
const work = (more: Partial<ArchiveWork> = {}): ArchiveWork => ({
  signal,
  engine,
  access: async () => {},
  progress: () => {},
  ...more,
});
let root: string;
beforeEach(async () => {
  root = await temporaryRoot('viewer-seven-zip-');
});
afterEach(async () => {
  await trashTemporary(root);
});
async function saved(name: string, bytes: Uint8Array): Promise<string> {
  const file = path.join(root, name);
  await writeFile(file, bytes);
  return file;
}
/** A folder with a script, an empty file, a long file and names beyond ASCII. */
async function folder(): Promise<string> {
  const made = path.join(root, 'Fotografii ăîș');
  await mkdir(path.join(made, 'mare'), { recursive: true });
  await writeFile(path.join(made, 'long.txt'), 'valuri '.repeat(200_000));
  await writeFile(path.join(made, 'empty'), '');
  await writeFile(path.join(made, 'mare', 'țărm -1.txt'), 'nisip');
  await writeFile(path.join(made, '@run.sh'), '#!/bin/sh\n');
  await chmod(path.join(made, '@run.sh'), 0o755);
  return made;
}
async function sameFolder(made: string, extracted: string): Promise<void> {
  const list = async (from: string) => (await readdir(from, { recursive: true })).sort();
  expect(await list(extracted)).toEqual(await list(made));
  for (const name of ['long.txt', 'empty', 'mare/țărm -1.txt', '@run.sh'])
    expect(await readFile(path.join(extracted, name))).toEqual(
      await readFile(path.join(made, name)),
    );
  expect((await lstat(path.join(extracted, '@run.sh'))).mode & 0o100).toBe(0o100);
  expect((await lstat(path.join(extracted, 'long.txt'))).mode & 0o100).toBe(0);
}

describe.runIf(process.platform === 'darwin')('the bundled 7-Zip', () => {
  it('is there, unlike one at another path', () => {
    expect(engine.available()).toBe(true);
    expect(new SevenZip('/missing').available()).toBe(false);
  });

  it.each<[ArchiveFormat, string | undefined]>([
    ['zip', undefined],
    ['zip', 'two words -x'],
    ['7z', undefined],
    ['7z', 'Pä ss țară "x"'],
    ['tar.gz', undefined],
  ])('makes a %s with the password %s and extracts it as it was', async (format, password) => {
    const made = await folder();
    const target = path.join(root, 'made', 'archive.' + format);
    await mkdir(path.dirname(target));
    await createArchive([made], target, work(), { format, password });
    // nothing beside it: no temporary file is left
    expect(await readdir(path.dirname(target))).toEqual([path.basename(target)]);
    expect(await engine.locked(target, signal)).toBe(password !== undefined);
    const out = path.join(root, 'out');
    if (password !== undefined) {
      await expect(extractArchive(target, out, work())).rejects.toThrow(archiveLockedMessage);
      await expect(lstat(out)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(await engine.opens(target, 'another', signal)).toBe(false);
      expect(await engine.opens(target, password, signal)).toBe(true);
    }
    const done: number[] = [];
    const progress = (_file: string, bytes: number, total: number) => done.push(bytes / total);
    await extractArchive(target, out, work({ progress }), password);
    await sameFolder(made, out);
    expect(done.at(-1)).toBe(1);
  });

  it('hides the names of a locked 7-Zip and keeps those of a locked ZIP', async () => {
    const made = await folder();
    const sevenZip = path.join(root, 'a.7z');
    const zip = path.join(root, 'a.zip');
    await createArchive([made], sevenZip, work(), { format: '7z', password: 'secret' });
    await createArchive([made], zip, work(), { format: 'zip', password: 'secret' });
    await expect(engine.list(sevenZip, undefined, signal)).rejects.toThrow(archiveLockedMessage);
    await expect(engine.list(sevenZip, 'no', signal)).rejects.toThrow(archiveWrongPasswordMessage);
    expect((await engine.list(zip, undefined, signal)).map((item) => item.name)).toContain(
      'Fotografii ăîș/long.txt',
    );
  });

  it('makes a TAR other programs read, without the name of who made it', async () => {
    const target = path.join(root, 'a.tar.gz');
    await createArchive([await folder()], target, work(), { format: 'tar.gz' });
    const { stdout } = await run('/usr/bin/tar', ['-tvzf', target]);
    expect(stdout).toContain('long.txt');
    expect(stdout).not.toContain(process.env.USER ?? 'nobody-by-this-name');
  });

  it('refuses links, and a source that changes meanwhile, leaving the originals alone', async () => {
    const made = await folder();
    const target = path.join(root, 'a.7z');
    let changed = false;
    const access = async () => {
      if (!changed) await writeFile(path.join(made, 'late.txt'), 'x');
      changed = true;
    };
    const available = engine.create.bind(engine);
    const slow = Object.assign(new SevenZip(), {
      available: () => true,
      create: async (...given: Parameters<SevenZip['create']>) => {
        await available(...given);
        await writeFile(path.join(made, 'later.txt'), 'y');
      },
    });
    await expect(
      createArchive([made], target, work({ access, engine: slow }), { format: '7z' }),
    ).rejects.toThrow('A source changed while archiving');
    await symlink('/etc/hosts', path.join(made, 'link'));
    await expect(
      createArchive([made], path.join(root, 'b.7z'), work(), { format: '7z' }),
    ).rejects.toThrow('“link” is a link');
  });

  it.each([
    ['ZIP', 'Locked.zip', closedArchives.zip],
    ['ZIP with an open file', 'Mixed.zip', closedArchives.zipMixed],
    ['7-Zip', 'Locked.7z', closedArchives.sevenZip],
    ['7-Zip with hidden names', 'Sealed.7z', closedArchives.sevenZipHeaders],
    ['RAR 5', 'Locked.rar', closedArchives.rar],
    ['RAR 5 with hidden names', 'Sealed.rar', closedArchives.rarHeaders],
  ] as const)('opens a %s another program locked', async (_, name, bytes) => {
    const file = await saved(name, bytes);
    const out = path.join(root, 'out');
    expect(await engine.locked(file, signal)).toBe(true);
    expect(await engine.opens(file, 'Secret', signal)).toBe(false);
    await expect(extractArchive(file, out, work())).rejects.toThrow(archiveLockedMessage);
    await extractArchive(file, out, work(), 'secret');
    expect(await readFile(path.join(out, 'a.txt'), 'utf8')).toBe('alpha text\n');
    // the sample with hidden names holds one file
    if (name !== 'Sealed.7z')
      expect(await readFile(path.join(out, 'b.txt'), 'utf8')).toBe('beta text\n');
  });

  it.each([
    ['tar', ['-cf']],
    ['tar.xz', ['-cJf']],
    ['tar.bz2', ['-cjf']],
    ['tar.zst', ['--zstd', '-cf']],
    ['cpio', ['--format', 'cpio', '-cf']],
    ['iso', ['--format', 'iso9660', '-cf']],
  ] as const)('extracts a .%s made by macOS', async (extension, flags) => {
    const made = path.join(root, 'Notes');
    await mkdir(made);
    await writeFile(path.join(made, 'a.txt'), 'alpha');
    await writeFile(path.join(made, 'b.txt'), 'beta'.repeat(50_000));
    const file = path.join(root, 'Notes.' + extension);
    await run('/usr/bin/tar', [...flags, file, '-C', root, 'Notes']);
    const out = path.join(root, 'out');
    await extractArchive(file, out, work());
    expect((await readdir(out)).sort()).toEqual(['a.txt', 'b.txt']);
    expect(await readFile(path.join(out, 'b.txt'), 'utf8')).toBe('beta'.repeat(50_000));
  });

  it('extracts a cabinet', async () => {
    const { containerSamples } = await import('@tools/playground/samples/packed');
    const sample = containerSamples().find((item) => item.formats.includes('cab'))!;
    const file = await saved('Field.cab', Buffer.from(sample.bytes));
    await extractArchive(file, path.join(root, 'out'), work());
    expect(await readFile(path.join(root, 'out/Field.txt'), 'utf8')).toContain('Field notes');
  });

  it.each(['../up.txt', '/tmp/absolute.txt', 'a/../../up.txt', 'c:up.txt', 'back\\slash.txt'])(
    'writes nothing for a file named %s',
    async (name) => {
      const file = await saved(
        'bad.zip',
        zipSync({ 'ok.txt': strToU8('ok'), [name]: strToU8('x') }),
      );
      const out = path.join(root, 'out');
      await expect(extractArchive(file, out, work())).rejects.toThrow('Unsafe archive path.');
      expect(await readdir(root)).toEqual(['bad.zip']);
    },
  );

  it('writes nothing for a link', async () => {
    await symlink('/etc/hosts', path.join(root, 'link'));
    await run('/usr/bin/tar', ['-cf', path.join(root, 'l.tar'), '-C', root, 'link']);
    await expect(
      extractArchive(path.join(root, 'l.tar'), path.join(root, 'out'), work()),
    ).rejects.toThrow(extractionRefusals.special);
    expect((await readdir(root)).sort()).toEqual(['l.tar', 'link']);
  });

  it('stops at contents that are not what the list says', async () => {
    const data = Buffer.from(zipSync({ 'a.txt': strToU8('alpha'), 'b.txt': strToU8('beta') }));
    const first = data.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
    const wrongSum = Buffer.from(data);
    wrongSum.writeUInt32LE(7, first + 16);
    const wrongSize = Buffer.from(data);
    wrongSize.writeUInt32LE(50_000_000, first + 24);
    for (const [name, bytes] of Object.entries({ wrongSum, wrongSize }))
      await expect(
        extractArchive(await saved(name + '.zip', bytes), path.join(root, name), work()),
      ).rejects.toThrow(/do not match|damaged/);
  });

  it('says a part of a split archive is one', async () => {
    const zip = Buffer.concat([Buffer.from('the end of an entry'), zipEndOnDisk(4)]);
    for (const [file, problem] of [
      [await saved('Survey.zip', zip), '“Survey.z01” is missing'],
      // a volume under a name no volume has
      [await saved('Survey.cbr.7z', closedArchives.rarFirstVolume), splitArchiveMessage],
    ] as const)
      await expect(extractArchive(file, path.join(root, 'out'), work())).rejects.toThrow(problem);
  });

  it('ends at once when it is cancelled', async () => {
    const target = path.join(root, 'a.7z');
    await createArchive([await folder()], target, work(), { format: '7z' });
    const abort = new AbortController();
    const extracting = extractArchive(
      target,
      path.join(root, 'out'),
      work({ signal: abort.signal, progress: () => abort.abort() }),
    );
    await expect(extracting).rejects.toThrow();
  });

  it('marks what it extracts as the archive is marked, once each', async () => {
    const file = await saved('a.zip', zipSync({ 'a.txt': strToU8('a'), 'b.txt': strToU8('b') }));
    const marked: string[] = [];
    const mark = (_archive: string, made: string) => !!marked.push(path.basename(made));
    await extractArchive(file, path.join(root, 'out'), work({ mark }));
    expect(marked).toEqual(['a.txt', 'b.txt']);
    const asked: string[] = [];
    const unmarked = (_archive: string, made: string) => !asked.push(made);
    await extractArchive(file, path.join(root, 'again'), work({ mark: unmarked }));
    expect(asked).toHaveLength(1);
  });
});

describe('without 7-Zip', () => {
  it('makes only a ZIP without a password', async () => {
    const file = await saved('a.txt', strToU8('a'));
    const own = work({ engine: new SevenZip('/missing') });
    for (const made of [{ format: '7z' }, { format: 'zip', password: 'secret' }] as const)
      await expect(createArchive([file], path.join(root, 'x'), own, made)).rejects.toThrow(
        'makes ZIP archives without a password only',
      );
    await createArchive([file], path.join(root, 'a.zip'), own);
    expect((await lstat(path.join(root, 'a.zip'))).size).toBeGreaterThan(0);
  });
});

describe('a password', () => {
  it('is given once, by its ticket, and not after an hour', () => {
    let now = 0;
    const passwords = new ArchivePasswords(() => now);
    const ticket = passwords.hold('secret');
    expect(ticket).not.toContain('secret');
    expect(passwords.take(ticket)).toBe('secret');
    expect(() => passwords.take(ticket)).toThrow('does not keep');
    const late = passwords.hold('secret');
    now += 60 * 60 * 1000 + 1;
    expect(() => passwords.take(late)).toThrow('does not keep');
  });
  it('is refused where another program could not read it', () => {
    expect(archivePasswordProblem('simple 1!', 'zip')).toBeUndefined();
    expect(archivePasswordProblem('țară', 'zip')).toContain('7-Zip');
    expect(archivePasswordProblem('țară', '7z')).toBeUndefined();
    expect(archivePasswordProblem('a\nb', '7z')).toContain('line breaks');
    expect(archivePasswordProblem('a', 'tar.gz')).toContain('no password');
  });
});

it('puts the format’s ending on a name, in place of another', () => {
  expect(archiveFileName('Trip.zip', '7z')).toBe('Trip.7z');
  expect(archiveFileName('Trip.tar.gz', 'zip')).toBe('Trip.zip');
  expect(archiveFileName(' v1.2 ', 'tar.gz')).toBe('v1.2.tar.gz');
  expect(archiveFileName('.zip', 'zip')).toBeUndefined();
});

it('reads a list with a value that looks like another field', () => {
  const list =
    'Path = a = b\nSize = 3\nAttributes = A -rwxr-xr-x\nCRC = 0000000A\nEncrypted = +\n\n';
  expect(packedItems(list)).toEqual([
    {
      name: 'a = b',
      size: 3,
      directory: false,
      special: false,
      encrypted: true,
      executable: true,
      crc: 10,
    },
  ]);
  expect(() => packedItems('Path = a\nSize = \n\n')).toThrow('damaged');
});
