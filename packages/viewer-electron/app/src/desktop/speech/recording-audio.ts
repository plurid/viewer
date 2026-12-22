import { spawn } from 'node:child_process';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { speechSampleRate } from '@/domain/speech/audio-format';
import { mediaDemuxer } from '@/desktop/transforms/media';

export interface RecordingAudio {
  file: string;
  handle: FileHandle;
  /** Seconds into the recording to begin at, and how many to read. */
  from: number;
  seconds: number;
}

const unreadable = 'Viewer couldn’t read this recording’s sound.';

/**
 * A recording's sound as the recognizer takes it: 16 kHz mono, a piece at a time. The next piece is
 * decoded when the one before it is used, so a recording of any length needs little memory.
 */
export async function* recordingAudio(
  ffmpeg: string,
  { file, handle, from, seconds }: RecordingAudio,
  signal: AbortSignal,
): AsyncGenerator<Buffer> {
  signal.throwIfAborted();
  const child = spawn(
    ffmpeg,
    [
      ...['-v', 'error', '-nostdin'],
      ...['-max_alloc', '268435456'],
      ...['-protocol_whitelist', 'fd,pipe'],
      ...['-f', mediaDemuxer(path.extname(file).slice(1))],
      ...(from > 0 ? ['-ss', from.toFixed(3)] : []),
      ...['-fd', '3', '-i', 'fd:'],
      ...['-map', '0:a:0', '-vn', '-sn', '-dn'],
      ...['-t', seconds.toFixed(3)],
      ...['-ac', '1', '-ar', String(speechSampleRate)],
      ...['-f', 's16le', 'pipe:1'],
    ],
    {
      stdio: ['ignore', 'pipe', 'ignore', handle.fd],
      env: { PATH: '/usr/bin:/bin', LC_ALL: 'C', LANG: 'C' },
    },
  );
  const stop = () => child.kill('SIGKILL');
  signal.addEventListener('abort', stop, { once: true });
  const ended = new Promise<number | null>((resolve) => {
    child.once('error', () => resolve(null));
    child.once('close', resolve);
  });
  try {
    // a sample is two bytes, and a pipe may split it
    let odd: Buffer = Buffer.alloc(0);
    for await (const chunk of child.stdout as AsyncIterable<Buffer>) {
      signal.throwIfAborted();
      const bytes = odd.byteLength ? Buffer.concat([odd, chunk]) : chunk;
      const whole = bytes.byteLength - (bytes.byteLength % 2);
      odd = bytes.subarray(whole);
      if (whole) yield bytes.subarray(0, whole);
    }
    const code = await ended;
    signal.throwIfAborted();
    if (code !== 0) throw new Error(unreadable);
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
    await ended;
  }
}
