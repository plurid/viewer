import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import type { DiskImageFormat } from '@/domain/operations/disk-images';
import { lstat } from '@/desktop/files/stats';

export interface DiskImageWork {
  signal: AbortSignal;
  access(files: readonly string[]): Promise<void>;
  /** How far the image is, 0 to 1. Not called while the tool cannot tell. */
  progress(fraction: number): void;
}
export interface DiskImageOptions {
  format: DiskImageFormat;
  /** The name of the volume the image shows when opened. */
  volumeName: string;
}
/** Makes an image file at `target`, which does not exist yet, from the folder `source`. */
export interface DiskImageMaker {
  create(
    source: string,
    target: string,
    options: DiskImageOptions,
    work: DiskImageWork,
  ): Promise<void>;
}

/** A build or a platform that makes no disk images. */
export const unavailableDiskImages: DiskImageMaker = {
  create: async () => {
    throw new Error('This build of Viewer can’t make disk images.');
  },
};

/** `hdiutil` image types: zlib-compressed and read-only, or read/write. */
const imageTypes: Readonly<Record<DiskImageFormat, string>> = {
  compressed: 'UDZO',
  writable: 'UDRW',
};
const tool = '/usr/bin/hdiutil';
type Launch = (file: string, args: readonly string[]) => ChildProcess;

/** What `hdiutil` gave as its reason, from `hdiutil: create failed - No space left on device`. */
function failureReason(output: string): string {
  const line = output
    .split('\n')
    .map((value) => value.trim())
    .findLast((value) => value.startsWith('hdiutil:'));
  const reason = line?.replace(/^hdiutil:\s*(?:create failed\s*-\s*)?/, '').trim();
  return reason ? reason.replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 300) : '';
}

/**
 * A DISK IMAGE FROM A FOLDER, made by macOS's own `hdiutil create -srcfolder`: the folder's
 * contents become the volume's. The tool never writes over an existing file, so `target` must be a
 * new path that ends in `.dmg` (it adds the extension to any other name). Cancelling sends it
 * SIGTERM, on which it removes what it had written.
 */
export function hdiutilDiskImages(
  launch: Launch = (file, args) => spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'] }),
): DiskImageMaker {
  return {
    async create(source, target, options, work) {
      if (process.platform !== 'darwin') throw new Error('Disk images are made on macOS.');
      if (!target.toLowerCase().endsWith('.dmg'))
        throw new Error('A disk image is written under a name that ends in .dmg.');
      work.signal.throwIfAborted();
      await work.access([source, target]);
      if (!(await lstat(source)).isDirectory())
        throw new Error('A disk image is made from a folder.');
      work.signal.throwIfAborted();
      const child = launch(tool, [
        'create',
        '-srcfolder',
        source,
        '-format',
        imageTypes[options.format],
        '-volname',
        options.volumeName,
        // one `PERCENT:<n>` line at a time on standard output; -1 while it cannot tell
        '-puppetstrings',
        '-o',
        target,
      ]);
      const cancel = () => child.kill('SIGTERM');
      work.signal.addEventListener('abort', cancel, { once: true });
      let errors = '';
      let pending = '';
      child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
        const lines = (pending + chunk).split('\n');
        pending = lines.pop() ?? '';
        for (const line of lines) {
          const percent = /^PERCENT:(-?\d+(?:\.\d+)?)/.exec(line.trim());
          const value = percent ? Number(percent[1]) : -1;
          if (value >= 0 && value <= 100) work.progress(value / 100);
        }
      });
      child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
        errors = (errors + chunk).slice(-4000);
      });
      try {
        const code = await new Promise<number | null>((resolve, reject) => {
          child.once('error', reject);
          child.once('close', resolve);
        });
        work.signal.throwIfAborted();
        if (code !== 0) {
          const reason = failureReason(errors);
          throw new Error(
            reason
              ? `The disk image could not be made: ${reason}.`
              : 'The disk image could not be made.',
          );
        }
      } finally {
        work.signal.removeEventListener('abort', cancel);
      }
    },
  };
}
