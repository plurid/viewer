import { lstat, fileStat } from '@/desktop/files/stats';
import type { FileStats as Stats } from '@/desktop/files/stats';

import { sameVersionItem } from '@/desktop/files/item-identity';
import { constants } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { chmod, mkdir, open, readdir, statfs, utimes } from 'node:fs/promises';
import path from 'node:path';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { Archives, archiveFingerprint, refuseSplitArchive } from '@/desktop/previews/archives';
import { fileCoordination } from '@/desktop/files/file-coordination';
import { crc32 } from 'node:zlib';
import type { ArchiveFormat } from '@/domain/operations/archives';
import { archivePasswordProblem } from '@/domain/operations/archives';
import { extractionRefusals } from '@/domain/files/archive-limits';
import { formatBytes } from '@/domain/files/entries';
import { archiveFile } from '@/domain/operations/extract';
import type { PackedItem } from './seven-zip';
import { ArchiveLockedError, SevenZip } from './seven-zip';

export interface ArchiveWork {
  signal: AbortSignal;
  access(files: readonly string[]): Promise<void>;
  progress(file: string, done: number, total: number): void;
  /** 7-Zip, by default the bundled one. Without it only ZIP is made, and ZIP and TAR extracted. */
  engine?: SevenZip;
  /** Gives an extracted file the archive's download mark; false when the archive has none. */
  mark?(archive: string, file: string): boolean;
}
export interface NewArchive {
  format: ArchiveFormat;
  password?: string;
}
/** What Viewer's own ZIP writer takes; 7-Zip makes a larger one. */
const ownLimits = { entries: 20_000, bytes: 2_000_000_000 };
/** A list this long still fits in memory, with room for its checks. */
const entryLimit = 500_000;
const same = (before: Stats, after: Stats) =>
  sameVersionItem(before, after) &&
  before.ctimeMs === after.ctimeMs &&
  before.mtimeMs === after.mtimeMs &&
  before.size === after.size;
/** Portable names also avoid ambiguous case/Unicode collisions on macOS. */
function archiveName(name: string): string {
  if (
    !name ||
    name.includes('\0') ||
    name.includes('\\') ||
    name.startsWith('/') ||
    /^[a-z]:/i.test(name)
  )
    throw new Error('Unsafe archive path.');
  const parts = name.split('/').filter((part) => part && part !== '.');
  if (parts.some((part) => part === '..' || part.includes(':') || part.length > 255))
    throw new Error('Unsafe archive path.');
  return parts.join('/');
}
/** Validates a local entry being added to an archive and names the offending item when rejected. */
function sourceArchiveName(name: string, file: string): string {
  const leaf = path.basename(file) || name;
  if (name.includes('\\'))
    throw new Error(
      `Can’t add “${leaf}” to an archive because its name contains “\\”, which isn’t portable across systems. Rename it and try again.`,
    );
  const parts = name.split('/').filter((part) => part && part !== '.');
  if (parts.some((part) => part.includes(':')))
    throw new Error(
      `Can’t add “${leaf}” to an archive because its name contains “:” (a slash in Finder), which isn’t portable across systems. Rename it and try again.`,
    );
  if (parts.some((part) => part.length > 255))
    throw new Error(
      `Can’t add “${leaf}” to an archive because its name is longer than 255 characters. Rename it and try again.`,
    );
  return archiveName(name);
}
interface SourceEntry {
  file: string;
  name: string;
  info: Stats;
  children?: string[];
}
/** Every file and folder of the selection, with the names they get in the archive. */
async function sourceEntries(sources: readonly string[], work: ArchiveWork) {
  const entries: SourceEntry[] = [];
  const names = new Set<string>();
  let total = 0;
  const visit = async (file: string, name: string) => {
    work.signal.throwIfAborted();
    await work.access([file]);
    name = sourceArchiveName(name, file);
    const key = name.normalize('NFC').toLocaleLowerCase('en-US');
    if (!name || names.has(key))
      throw new Error('The selection has conflicting archive names. Choose files from one folder.');
    names.add(key);
    if (entries.length >= entryLimit)
      throw new Error('An archive holds at most 500,000 files and folders.');
    const info = await lstat(file);
    if (!info.isDirectory() && !info.isFile())
      throw new Error(
        `“${path.basename(file)}” is a link or a special file, which an archive made here can’t hold. The original files were left untouched.`,
      );
    const children = info.isDirectory() ? (await readdir(file)).sort() : undefined;
    entries.push({ file, name, info, children });
    total += info.isFile() ? info.size : 0;
    for (const child of children ?? []) await visit(path.join(file, child), `${name}/${child}`);
  };
  for (const source of sources) await visit(source, path.basename(source));
  return { entries, total };
}
async function childrenUnchanged({ file, children }: SourceEntry): Promise<boolean> {
  return !children || JSON.stringify((await readdir(file)).sort()) === JSON.stringify(children);
}
const sourceChanged = 'A source changed while archiving. The original files were left untouched.';

export async function createArchive(
  sources: readonly string[],
  target: string,
  work: ArchiveWork,
  { format, password }: NewArchive = { format: 'zip' },
): Promise<void> {
  const engine = work.engine ?? new SevenZip();
  const problem = password === undefined ? undefined : archivePasswordProblem(password, format);
  if (problem) throw new Error(problem);
  const { entries, total } = await sourceEntries(sources, work);
  const own =
    format === 'zip' &&
    password === undefined &&
    entries.length <= ownLimits.entries &&
    total <= ownLimits.bytes;
  if (own) return createZip(entries, total, target, work);
  // the App Store build's helpers can't read the folders a person opened
  if (!engine.available() || process.mas)
    throw new Error(
      format === 'zip' && password === undefined
        ? 'ZIP creation is limited to 2 GB and 20,000 entries in this build of Viewer.'
        : 'This build of Viewer makes ZIP archives without a password only.',
    );
  await fileCoordination.run(
    sources.map((source) => ({ path: source, mode: 'read' as const })),
    async (signal) => {
      await engine.create(sources, target, {
        format,
        password,
        signal: signal ?? work.signal,
        total,
        progress: (fraction) => work.progress(sources[0]!, Math.round(fraction * total), total),
      });
      for (const entry of entries) {
        work.signal.throwIfAborted();
        const now = await lstat(entry.file);
        // a file that was only in iCloud arrives while it is read, which its change time records
        const unchanged =
          sameVersionItem(entry.info, now) &&
          entry.info.mtimeMs === now.mtimeMs &&
          (entry.info.isDirectory() || entry.info.size === now.size);
        if (!unchanged || !(await childrenUnchanged(entry))) throw new Error(sourceChanged);
      }
    },
    work.signal,
  );
  await chmod(target, 0o644);
}
/** A ZIP by Viewer's own writer, on every system. */
async function createZip(
  entries: readonly SourceEntry[],
  total: number,
  target: string,
  work: ArchiveWork,
): Promise<void> {
  const output = await open(target, 'wx', 0o600);
  let writes = Promise.resolve(),
    done = 0;
  const zip = new Zip((error, data) => {
    writes = writes.then(async () => {
      if (error) throw error;
      work.signal.throwIfAborted();
      await output.writeFile(data);
    });
    void writes.catch(() => {});
  });
  try {
    for (const entry of entries) {
      work.signal.throwIfAborted();
      await work.access([entry.file]);
      const archiveEntry = async (signal?: AbortSignal) => {
        signal?.throwIfAborted();
        const actual = fileCoordination.path(entry.file);
        await work.access([actual]);
        if (entry.info.isFile()) {
          const hydrated = await lstat(actual);
          if (!hydrated.isFile() || !sameVersionItem(hydrated, entry.info))
            throw new Error('A source changed while waiting for its file provider.');
          // Placeholder metadata is captured during traversal; hydrated length
          // and modification times are captured before the first content byte.
          total += hydrated.size - entry.info.size;
          if (total > ownLimits.bytes) throw new Error('ZIP creation is limited to 2 GB.');
          entry.info = hydrated;
        }
        const stream = entry.info.isDirectory()
          ? new ZipPassThrough(entry.name + '/')
          : new ZipDeflate(entry.name, { level: 1 });
        stream.os = 3;
        stream.attrs = (entry.info.mode & 0o777) << 16;
        stream.mtime = entry.info.mtime;
        zip.add(stream);
        if (entry.info.isDirectory()) stream.push(new Uint8Array(), true);
        else {
          const input = await open(
            actual,
            constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
          );
          try {
            if (!same(entry.info, await fileStat(input)))
              throw new Error('A source changed before archiving.');
            const buffer = Buffer.allocUnsafe(64 * 1024);
            let offset = 0;
            while (offset < entry.info.size) {
              work.signal.throwIfAborted();
              signal?.throwIfAborted();
              const { bytesRead } = await input.read(
                buffer,
                0,
                Math.min(buffer.length, entry.info.size - offset),
                null,
              );
              if (!bytesRead) throw new Error('A source changed while archiving.');
              stream.push(buffer.subarray(0, bytesRead));
              await writes;
              offset += bytesRead;
              done += bytesRead;
              work.progress(entry.file, done, total);
            }
            stream.push(new Uint8Array(), true);
          } finally {
            await input.close();
          }
        }
        await writes;
        signal?.throwIfAborted();
      };
      if (entry.info.isDirectory()) await archiveEntry();
      else
        await fileCoordination.run([{ path: entry.file, mode: 'read' }], archiveEntry, work.signal);
    }
    for (const entry of entries) {
      if (!same(entry.info, await lstat(entry.file)) || !(await childrenUnchanged(entry)))
        throw new Error(sourceChanged);
    }
    zip.end();
    await writes;
    await output.sync();
    await chmod(target, 0o644);
  } finally {
    zip.terminate();
    await writes.catch(() => {});
    await output.close();
  }
}
export async function extractArchive(
  source: string,
  target: string,
  work: ArchiveWork,
  password?: string,
): Promise<void> {
  return fileCoordination.run(
    [{ path: source, mode: 'read' }],
    async (signal) => {
      signal?.throwIfAborted();
      await extractCoordinated(
        source,
        target,
        { ...work, signal: signal ?? work.signal },
        password,
      );
      signal?.throwIfAborted();
    },
    work.signal,
  );
}
/** The macOS archiver's copies of resource forks: nothing a person extracts on purpose. */
const resourceForks = '__MACOSX';

/**
 * What an extraction writes, with names relative to the output folder. Most archives hold one
 * folder with everything inside, often named like the archive: its contents become the output,
 * so "Photos.zip" gives "Photos/…" and never "Photos/Photos/…".
 */
export function unwrapped<Entry extends { name: string; directory: boolean }>(
  entries: readonly Entry[],
): Entry[] {
  const kept = entries.filter(
    (entry) => entry.name !== resourceForks && !entry.name.startsWith(resourceForks + '/'),
  );
  const tops = new Set(kept.filter((entry) => entry.name).map((entry) => entry.name.split('/')[0]));
  const [single] = tops;
  if (tops.size !== 1 || !single) return kept;
  const folder = kept.every((entry) => entry.name !== single || entry.directory);
  const inside = kept.some((entry) => entry.name.startsWith(single + '/'));
  if (!folder || !inside) return kept;
  return kept
    .filter((entry) => entry.name !== single)
    .map((entry) => ({ ...entry, name: entry.name.slice(single.length + 1) }));
}
/** Names an extraction can write: relative, inside the output, none of them twice. */
function safeEntries<Entry extends { name: string; directory: boolean }>(
  entries: readonly Entry[],
): (Entry & { original: string })[] {
  const names = new Map<string, boolean>();
  const keyOf = (name: string) => name.normalize('NFC').toLocaleLowerCase('en-US');
  const safe = entries.map((entry) => {
    const name = archiveName(entry.name);
    if (!name && !entry.directory) throw new Error('Unsafe empty archive path.');
    const key = keyOf(name);
    if (name && names.has(key))
      throw new Error(
        'The archive has duplicate or conflicting file names. Nothing was extracted.',
      );
    if (name) names.set(key, entry.directory);
    return { ...entry, name, original: entry.name };
  });
  for (const entry of safe) {
    let parent = path.posix.dirname(entry.name);
    while (parent !== '.') {
      if (names.get(keyOf(parent)) === false)
        throw new Error('An archive file conflicts with a folder. Nothing was extracted.');
      parent = path.posix.dirname(parent);
    }
  }
  return safe;
}
async function extractCoordinated(
  source: string,
  target: string,
  work: ArchiveWork,
  password?: string,
): Promise<void> {
  await work.access([source]);
  const before = await archiveFingerprint(source);
  const engine = work.engine ?? new SevenZip();
  const files =
    engine.available() && archiveFile(path.basename(source))
      ? await extractPacked(engine, source, target, work, password)
      : await extractOwn(source, target, work);
  // files from a downloaded archive are downloaded files: macOS checks them before they first open
  if (work.mark) for (const file of files) if (!work.mark(source, file)) break;
  if ((await archiveFingerprint(source)) !== before)
    throw new Error('The archive changed during extraction. Retry with the current file.');
}
/** ZIP and TAR by Viewer's own readers, on every system. Returns the files written. */
async function extractOwn(source: string, target: string, work: ArchiveWork): Promise<string[]> {
  const archives = new Archives();
  const files: string[] = [];
  try {
    const extracted = unwrapped(safeEntries(await archives.extractionEntries(source)));
    await mkdir(target, { mode: 0o700 });
    const total = extracted.reduce((sum, entry) => sum + entry.size, 0);
    let done = 0;
    for (const entry of extracted) {
      work.signal.throwIfAborted();
      await work.access([source]);
      if (!entry.name) continue;
      const file = path.join(target, entry.name);
      if (entry.directory) {
        await mkdir(file, { recursive: true, mode: 0o700 });
        continue;
      }
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      const data = await archives.read(source, entry.original);
      work.signal.throwIfAborted();
      const output = await open(file, 'wx', 0o600);
      try {
        await output.writeFile(data);
        await output.sync();
      } finally {
        await output.close();
      }
      files.push(file);
      done += data.length;
      work.progress(source, done, total);
    }
  } finally {
    archives.release(source);
  }
  return files;
}
/**
 * Any archive, read by 7-Zip and written here. The whole list is checked before anything is
 * written; then the files' contents arrive one after the other, and each is held to the length and
 * the checksum the list gave. Returns the files written.
 */
async function extractPacked(
  engine: SevenZip,
  source: string,
  target: string,
  work: ArchiveWork,
  password?: string,
): Promise<string[]> {
  await refuseSplitArchive(source);
  const items = await engine.list(source, password, work.signal);
  if (!items.length) throw new Error('This archive is empty. Nothing was extracted.');
  if (items.length > entryLimit)
    throw new Error('Extraction is limited to 500,000 archive entries. Nothing was extracted.');
  if (items.some((item) => item.special)) throw new Error(extractionRefusals.special);
  if (password === undefined && items.some((item) => item.encrypted))
    throw new ArchiveLockedError(false);
  const safe = safeEntries(items.map((item, index) => ({ ...item, index })));
  const total = items.reduce((sum, item) => sum + item.size, 0);
  await requireSpace(path.dirname(target), total);
  await mkdir(target, { mode: 0o700 });
  const outputs = new Map<number, string>();
  for (const { name, index, directory } of unwrapped(safe)) {
    if (!name) continue;
    const file = path.join(target, name);
    if (directory) await mkdir(file, { recursive: true, mode: 0o700 });
    else outputs.set(index, file);
  }
  await engine.contents(source, password, work.signal, (stream) =>
    writeContents(stream, items, outputs, (done) => work.progress(source, done, total)),
  );
  return [...outputs.values()];
}
async function requireSpace(folder: string, bytes: number): Promise<void> {
  const space = await statfs(folder);
  const free = space.bavail * space.bsize;
  // some network drives report no size at all
  if (space.blocks && bytes > free)
    throw new Error(
      `The archive’s files need ${formatBytes(bytes)} and the disk has ${formatBytes(free)} free. Nothing was extracted.`,
    );
}
/** Cuts one stream of contents into the listed files; those without an output are passed over. */
async function writeContents(
  stream: AsyncIterable<Buffer>,
  items: readonly PackedItem[],
  outputs: ReadonlyMap<number, string>,
  progress: (done: number) => void,
): Promise<void> {
  const mismatch = 'The archive’s contents do not match its list of files. Nothing was extracted.';
  let index = -1;
  let left = 0;
  let checksum = 0;
  let done = 0;
  let output: FileHandle | undefined;
  /** Ends the file being written and starts the next one that has contents. */
  const advance = async (): Promise<boolean> => {
    for (;;) {
      const item = items[index];
      if (item && !item.directory) {
        if (item.crc !== undefined && item.crc !== checksum) throw new Error(mismatch);
        await output?.close();
        output = undefined;
        const file = outputs.get(index);
        if (file && item.modified) await utimes(file, item.modified, item.modified);
      }
      const next = items[++index];
      if (!next) return false;
      if (next.directory) continue;
      const file = outputs.get(index);
      if (file) {
        await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
        output = await open(file, 'wx', next.executable ? 0o700 : 0o600);
      }
      left = next.size;
      checksum = 0;
      if (left) return true;
    }
  };
  try {
    let more = await advance();
    for await (const chunk of stream) {
      let rest = chunk;
      while (rest.length) {
        if (!more) throw new Error(mismatch);
        const part = rest.subarray(0, left);
        await output?.writeFile(part);
        checksum = crc32(part, checksum);
        left -= part.length;
        done += part.length;
        rest = rest.subarray(part.length);
        if (!left) more = await advance();
      }
      progress(done);
    }
    if (more) throw new Error(mismatch);
  } finally {
    await output?.close();
  }
}
