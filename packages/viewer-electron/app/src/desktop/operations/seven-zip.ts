import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { constants, existsSync } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Readable, Writable } from 'node:stream';
import { createGzip } from 'node:zlib';
import { assetPath } from '@/desktop/native/assets';
import { fileCoordination } from '@/desktop/files/file-coordination';
import type { ArchiveFormat } from '@/domain/operations/archives';
import { archiveLockedMessage, archiveWrongPasswordMessage } from '@/domain/operations/archives';
import { compressedTar, lockableArchive } from '@/domain/operations/extract';

/** One item of an archive, in the order 7-Zip gives their contents. */
export interface PackedItem {
  name: string;
  size: number;
  directory: boolean;
  /** A link, a device or anything else that is not a file or a folder. */
  special: boolean;
  encrypted: boolean;
  executable: boolean;
  crc?: number;
  modified?: Date;
}

/** The archive needs a password (`wrong` false), or was given one that does not open it. */
export class ArchiveLockedError extends Error {
  constructor(readonly wrong: boolean) {
    super(wrong ? archiveWrongPasswordMessage : archiveLockedMessage);
  }
}

const damaged = 'The archive is damaged or incomplete, or its kind is not one Viewer reads.';
/** Names and sizes only: a list this long is far past the entries an extraction takes. */
const listBytes = 256 * 1024 * 1024;
const errorBytes = 16 * 1024;

/**
 * 7-Zip runs apart from Viewer and without the network. To read, it is given the archive as an
 * open file and no path, and it writes nothing: Viewer names and writes each file itself.
 */
const base = [
  '(version 1)(deny default)(import "dyld-support.sb")',
  '(allow syscall*)(allow mach-bootstrap)(allow mach-register (local-name-prefix ""))',
  '(allow sysctl-read)(allow file-read-metadata)',
  '(allow file-read* file-map-executable (subpath "/System")',
  '(literal "/dev/null" "/dev/urandom" "/dev/random" "/dev/fd/3")',
  '(subpath "/private/var/db/dyld") (subpath "/usr/lib") (subpath "/usr/share/locale")',
  '(literal (param "HELPER")))',
  '(allow process-exec (literal (param "HELPER")))',
  '(allow mach-lookup (global-name "com.apple.system.logger"))',
].join('');

interface Run {
  args: string[];
  /** The archive, as descriptor 3. */
  file?: number;
  password?: string;
  input?: Readable;
  /** Folders it may read, and the one it may write, to make an archive. */
  read?: readonly string[];
  write?: string;
  /** A warning fails it too: when an archive is made, one means a file was left out. */
  strict?: boolean;
  signal: AbortSignal;
  output(stream: Readable): Promise<void>;
}

const helperName = () => assetPath(`viewer-7zip-v1-darwin-${process.arch}`, 'viewer-7zip');

export class SevenZip {
  constructor(private helper: string = helperName()) {}

  available(): boolean {
    return process.platform === 'darwin' && existsSync(this.helper);
  }

  /** The archive's items. Throws `ArchiveLockedError` when their names need a password. */
  async list(file: string, password: string | undefined, signal: AbortSignal) {
    let text = '';
    const collect = async (stream: Readable) => {
      stream.setEncoding('utf8');
      for await (const chunk of stream) {
        text += chunk as string;
        if (text.length > listBytes) throw new Error('The archive’s list of files is too long.');
      }
    };
    const list = ['l', '-slt', '-ba', '-sccUTF-8', '-bsp0', '-spd'];
    await this.opened(file, signal, async (fd) => {
      if (compressedTar(path.basename(file)))
        await this.throughTar(fd, signal, [...list, '-ttar', '-si'], collect);
      else
        await this.run({
          args: [...list, '/dev/fd/3'],
          file: fd,
          password,
          signal,
          output: collect,
        });
    });
    return packedItems(text);
  }

  /** The contents of every file, one after the other, in the order of `list`. */
  async contents(
    file: string,
    password: string | undefined,
    signal: AbortSignal,
    output: (stream: Readable) => Promise<void>,
  ): Promise<void> {
    const extract = ['x', '-so', '-bso0', '-bsp0', '-spd'];
    await this.opened(file, signal, async (fd) => {
      if (compressedTar(path.basename(file)))
        await this.throughTar(fd, signal, [...extract, '-ttar', '-si'], output);
      else await this.run({ args: [...extract, '/dev/fd/3'], file: fd, password, signal, output });
    });
  }

  /** Whether the archive, or any file in it, needs a password. */
  async locked(file: string, signal: AbortSignal): Promise<boolean> {
    if (!lockableArchive(path.basename(file))) return false;
    try {
      return (await this.list(file, undefined, signal)).some((item) => item.encrypted);
    } catch (error) {
      if (error instanceof ArchiveLockedError) return true;
      throw error;
    }
  }

  /** Tries a password on the archive's names, then on its smallest protected file. */
  async opens(file: string, password: string, signal: AbortSignal): Promise<boolean> {
    try {
      const items = await this.list(file, password, signal);
      const smallest = items
        .filter((item) => item.encrypted && !item.directory && item.size > 0)
        .sort((a, b) => a.size - b.size)[0];
      if (!smallest) return true;
      await this.opened(file, signal, (fd) =>
        this.run({
          // as a switch's value, so a name that starts with - or @ is only a name
          args: ['t', '-bso0', '-bsp0', '-spd', '-i!' + smallest.name, '/dev/fd/3'],
          file: fd,
          password,
          signal,
          output: drained,
        }),
      );
      return true;
    } catch (error) {
      if (error instanceof ArchiveLockedError) return false;
      throw error;
    }
  }

  /** Makes `target`, in a folder of its own that 7-Zip may write to. */
  async create(
    sources: readonly string[],
    target: string,
    options: {
      format: ArchiveFormat;
      password?: string;
      signal: AbortSignal;
      /** From 0 to 1. */
      progress(fraction: number): void;
      /** The sources' bytes. */
      total: number;
    },
  ): Promise<void> {
    const { format, password, signal, progress, total } = options;
    const items = await Promise.all(sources.map((source) => realpath(source)));
    const read = [...new Set(items.map((item) => path.dirname(item)))];
    const quiet = ['a', '-bso0', '-spd', '-y'];
    if (format === 'tar.gz') {
      const file = await open(target, 'wx', 0o600);
      let seen = 0;
      try {
        await this.run({
          args: [...quiet, '-ttar', '-so', '-bsp0', 'archive.tar', '--', ...items],
          read,
          signal,
          output: async (stream) => {
            await pipeline(
              stream,
              async function* (chunks: AsyncIterable<Buffer>) {
                for await (const chunk of chunks) {
                  seen += chunk.length;
                  progress(total ? Math.min(1, seen / total) : 1);
                  yield chunk;
                }
              },
              createGzip(),
              async (chunks: AsyncIterable<Buffer>) => {
                for await (const chunk of chunks) await file.writeFile(chunk);
              },
            );
          },
          strict: true,
        });
        await file.sync();
      } finally {
        await file.close();
      }
      return;
    }
    const kind =
      format === 'zip'
        ? ['-tzip', '-mcu=on', ...(password === undefined ? [] : ['-mem=AES256'])]
        : ['-t7z', ...(password === undefined ? [] : ['-mhe=on'])];
    const folder = await realpath(path.dirname(target));
    await this.run({
      args: [
        ...quiet,
        ...kind,
        '-bsp1',
        // without a value it asks, so the password is never among the arguments others can list
        ...(password === undefined ? [] : ['-p']),
        path.join(folder, path.basename(target)),
        '--',
        ...items,
      ],
      password,
      read,
      write: folder,
      strict: true,
      signal,
      output: async (stream) => {
        stream.setEncoding('utf8');
        for await (const chunk of stream) {
          const percent = [...(chunk as string).matchAll(/(\d{1,3})%/g)].at(-1)?.[1];
          if (percent) progress(Math.min(1, Number(percent) / 100));
        }
      },
    });
  }

  private opened(
    file: string,
    signal: AbortSignal,
    work: (fd: number) => Promise<void>,
  ): Promise<void> {
    return fileCoordination.run(
      [{ path: file, mode: 'read' }],
      async () => {
        const handle = await open(
          fileCoordination.path(file),
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        try {
          await work(handle.fd);
        } finally {
          await handle.close();
        }
      },
      signal,
    );
  }

  /** Unpacks the stream around a TAR and gives the TAR to a second 7-Zip. */
  private async throughTar(
    fd: number,
    signal: AbortSignal,
    args: string[],
    output: (stream: Readable) => Promise<void>,
  ): Promise<void> {
    await this.run({
      args: ['x', '-so', '-bso0', '-bsp0', '/dev/fd/3'],
      file: fd,
      signal,
      output: (tar) => this.run({ args, input: tar, signal, output }),
    });
  }

  private async run(run: Run): Promise<void> {
    run.signal.throwIfAborted();
    const child = this.start(run);
    const { stdin, stdout, stderr } = child as ChildProcess & {
      stdin: Writable;
      stdout: Readable;
      stderr: Readable;
    };
    let messages = '';
    stderr.setEncoding('utf8');
    stderr.on('data', (chunk: string) => {
      if (messages.length < errorBytes) messages += chunk;
    });
    const ended = new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    ended.catch(() => {});
    const stop = () => child.kill('SIGKILL');
    run.signal.addEventListener('abort', stop, { once: true });
    // it can end before it has read everything, which its exit code explains
    stdin.on('error', () => {});
    if (run.input) run.input.pipe(stdin);
    // an archive that asks when there is no password gets an empty line, and answers "wrong"
    else stdin.end((run.password ?? '') + '\n');
    let failure: unknown;
    try {
      await run.output(stdout);
    } catch (error) {
      failure = error;
      stop();
    }
    try {
      const code = await ended;
      run.signal.throwIfAborted();
      if (/Wrong password/i.test(messages))
        throw new ArchiveLockedError(run.password !== undefined);
      if (failure) throw failure;
      // 1 is a warning, such as data after the archive's end
      if (code !== 0 && (code !== 1 || run.strict)) throw new Error(problem(messages, run.strict));
    } finally {
      run.signal.removeEventListener('abort', stop);
      // the rest of it is read and dropped, so the program that writes it can end
      run.input?.unpipe(stdin);
      run.input?.resume();
    }
  }

  private start({ args, file, read = [], write }: Run): ChildProcess {
    const parameters = [
      ['HELPER', this.helper],
      ...read.map((folder, index) => ['READ' + index, folder]),
      ...(write ? [['WRITE', write]] : []),
    ].flatMap(([name, value]) => ['-D', `${name}=${value}`]);
    const profile =
      base +
      read.map((_folder, index) => `(allow file-read* (subpath (param "READ${index}")))`).join('') +
      (write ? '(allow file-read* file-write* (subpath (param "WRITE")))' : '');
    // the App Store build's helpers inherit its own sandbox
    const [program, flags] = process.mas
      ? [this.helper, args]
      : ['/usr/bin/sandbox-exec', [...parameters, '-p', profile, this.helper, ...args]];
    return spawn(program, flags, {
      stdio: ['pipe', 'pipe', 'pipe', ...(file === undefined ? [] : [file])],
      cwd: '/',
      env: { PATH: '/usr/bin:/bin', LC_ALL: 'en_US.UTF-8', LANG: 'en_US.UTF-8' },
    });
  }
}

function problem(messages: string, creating = false): string {
  if (/No space left/i.test(messages)) return 'There is not enough space on the disk.';
  return creating
    ? 'A file could not be read, so no archive was made. The original files were left untouched.'
    : damaged;
}

const drained = async (stream: Readable): Promise<void> => {
  stream.resume();
  await new Promise<void>((resolve, reject) => {
    stream.once('end', resolve);
    stream.once('error', reject);
  });
};

/** Reads `7zz l -slt`: a block of `Field = value` lines for each item, an empty line after it. */
export function packedItems(list: string): PackedItem[] {
  const items: PackedItem[] = [];
  for (const block of list.split(/\n\s*\n/)) {
    const fields = new Map<string, string>();
    for (const line of block.split('\n')) {
      const at = line.indexOf(' = ');
      // a field without a value ends at its sign; the first of a name counts
      const name = at < 0 ? line.replace(/ =$/, '') : line.slice(0, at);
      if (name && !fields.has(name)) fields.set(name, at < 0 ? '' : line.slice(at + 3));
    }
    const name = fields.get('Path');
    if (name === undefined) continue;
    const attributes = fields.get('Attributes') ?? '';
    const mode =
      fields.get('Mode') ||
      attributes.split(' ').find((part) => /^[a-z0-][r-][w-]/.test(part)) ||
      '';
    const directory = fields.get('Folder') === '+' || /^D/.test(attributes) || mode.startsWith('d');
    const size = Number(fields.get('Size') || (directory ? 0 : Number.NaN));
    if (!Number.isSafeInteger(size) || size < 0) throw new Error(damaged);
    const crc = /^[0-9a-f]{8}$/i.exec(fields.get('CRC') ?? '')?.[0];
    const modified = new Date((fields.get('Modified') ?? '').replace(' ', 'T'));
    items.push({
      name,
      size,
      directory,
      special: /^[lbcps]/.test(mode) || !!fields.get('Symbolic Link') || !!fields.get('Hard Link'),
      encrypted: fields.get('Encrypted') === '+',
      executable: mode.slice(1).includes('x'),
      ...(crc ? { crc: Number.parseInt(crc, 16) } : {}),
      ...(Number.isFinite(modified.getTime()) ? { modified } : {}),
    });
  }
  return items;
}
