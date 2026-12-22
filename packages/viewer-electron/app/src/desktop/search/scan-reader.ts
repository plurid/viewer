import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { constants, setPriority } from 'node:os';
import { z } from 'zod';
import type { DocumentEvidence } from '@/domain/services';
import type { EvidenceRegion } from '@/domain/files/inspection';
import { documentBytes } from '@/desktop/previews/formats';
import { fileCoordination } from '@/desktop/files/file-coordination';

/** The largest file the helper takes, whatever Settings allow. */
export const scanFileBytes = 64_000_000;
/** How long one file may take: sixteen dense pages on a slow Mac. */
const readTimeout = 120_000;
const answerCharacters = 16_000_000;

const unit = z.number().min(0).max(1);
const answerSchema = z.union([
  z.object({
    count: z.number().int().min(1),
    pages: z
      .array(
        z.object({
          page: z.number().int().min(1),
          lines: z.array(z.tuple([z.string(), unit, unit, unit, unit])).max(5000),
        }),
      )
      .max(16),
  }),
  z.object({ error: z.string() }),
]);

/** The text read from one scan or photo, each line with its place. */
export interface ScanText {
  evidence: DocumentEvidence[];
  /** The document has more pages than are read. */
  truncated: boolean;
}

/** The reader itself is missing or cannot start: no other file would fare better. */
export class ScanReaderUnavailable extends Error {}

/** Marks text that was read from a picture, not stored in the document as text. */
const scanSource = 'scan:';
export const isScanEvidence = (evidence: Pick<DocumentEvidence, 'source'>): boolean =>
  evidence.source.startsWith(scanSource);

const outline = (x: number, y: number, width: number, height: number): EvidenceRegion => {
  const right = Math.min(1, x + width);
  const bottom = Math.min(1, y + height);
  return [
    [x, y],
    [right, y],
    [right, bottom],
    [x, bottom],
  ];
};

function scanText(answer: z.infer<typeof answerSchema>, pdf: boolean): ScanText {
  // a damaged, locked or unknown picture has no text to find
  if ('error' in answer) return { evidence: [], truncated: false };
  const evidence = answer.pages.flatMap(({ page, lines }) =>
    lines
      .filter(([text]) => text.trim())
      .map(([text, x, y, width, height]): DocumentEvidence => ({
        source: `${scanSource}page ${page}`,
        text: text.slice(0, 2000),
        anchor: pdf
          ? { kind: 'pdf', page, region: outline(x, y, width, height), search: false }
          : { kind: 'image', x, y, width: Math.min(width, 1 - x), height: Math.min(height, 1 - y) },
      })),
  );
  return { evidence, truncated: answer.count > answer.pages.length };
}

/**
 * Reads the text in scans and photos with macOS’s own recognizer, one file at a time. The helper
 * starts with the first file and stays until `close`, so the recognizer loads once. This process
 * holds the folder grants: it reads the file and passes the bytes, never a path.
 */
export class ScanReader {
  private child?: ChildProcessWithoutNullStreams;
  private pending = '';
  private waiting?: { resolve(line: string): void; reject(error: Error): void };

  constructor(private helper: string) {}

  async read(file: string, pdf: boolean, signal: AbortSignal): Promise<ScanText> {
    const bytes = await fileCoordination.run(
      [{ path: file, mode: 'read' }],
      () => documentBytes(file, scanFileBytes),
      signal,
    );
    signal.throwIfAborted();
    const line = await this.ask(pdf, bytes, signal);
    return scanText(answerSchema.parse(JSON.parse(line)), pdf);
  }

  close(): void {
    this.stop(new Error('The text reader was closed.'));
  }

  private start(): ChildProcessWithoutNullStreams {
    const child = spawn(this.helper, ['serve'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: '/usr/bin:/bin' },
    });
    this.child = child;
    this.pending = '';
    const mine = (act: () => void) => () => {
      if (this.child === child) act();
    };
    child.on('error', (error) => {
      if (this.child === child) this.stop(new ScanReaderUnavailable(error.message));
    });
    child.on(
      'close',
      mine(() => this.stop(new Error('The text reader stopped.'))),
    );
    child.stdin.on('error', () => {});
    child.stderr.resume();
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (this.child !== child) return;
      this.pending += chunk;
      const end = this.pending.indexOf('\n');
      if (end >= 0) {
        const line = this.pending.slice(0, end);
        this.pending = this.pending.slice(end + 1);
        this.waiting?.resolve(line);
      } else if (this.pending.length > answerCharacters)
        this.stop(new Error('The text reader’s answer exceeded its limit.'));
    });
    // whatever the person is doing comes first
    if (child.pid !== undefined)
      try {
        setPriority(child.pid, constants.priority.PRIORITY_LOW);
      } catch {
        // it reads at the usual priority
      }
    return child;
  }

  private ask(pdf: boolean, bytes: Uint8Array, signal: AbortSignal): Promise<string> {
    const child = this.child ?? this.start();
    return new Promise<string>((resolve, reject) => {
      const abort = () => this.stop(new Error('Reading stopped.'));
      const late = setTimeout(
        () => this.stop(new Error('The text reader took too long.')),
        readTimeout,
      );
      const settled = () => {
        clearTimeout(late);
        signal.removeEventListener('abort', abort);
        this.waiting = undefined;
      };
      this.waiting = {
        resolve: (line) => {
          settled();
          resolve(line);
        },
        reject: (error) => {
          settled();
          reject(error);
        },
      };
      signal.addEventListener('abort', abort, { once: true });
      const head = Buffer.alloc(5);
      head.write(pdf ? 'P' : 'I', 'latin1');
      head.writeUInt32BE(bytes.length, 1);
      child.stdin.write(head);
      child.stdin.write(bytes);
    });
  }

  private stop(error: Error): void {
    const child = this.child;
    this.child = undefined;
    child?.kill('SIGKILL');
    this.waiting?.reject(error);
  }
}
