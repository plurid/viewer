import { spawn } from 'node:child_process';
import { z } from 'zod';
import { speechSampleRate, pcmEnergy } from '@/domain/speech/recognition';
import type { SpeechLanguage } from '@/domain/speech/recognition';
import type { RecognizedPhrase } from '@/domain/speech/recordings';

/** The longest utterance a session takes: the helper refuses more (`tools/speech-recognizer.cpp`). */
export const sessionUtteranceSeconds = 30;
const utteranceBytes = speechSampleRate * 2 * sessionUtteranceSeconds;
/** A tenth of a second: less is no speech. */
const leastBytes = 3200;
/** A level under which an utterance is not run: the recognizer invents words for silence. */
const quiet = 0.002;
const lineBytes = 262144;
/** How long the model may take to load, and one utterance to be recognized. */
const loadMs = 120000;
const utteranceMs = 120000;

const phrase = z
  .object({
    start: z.number().int().min(0),
    end: z.number().int().min(0),
    text: z.string().max(48000),
  })
  .strict();
const answer = z
  .object({
    text: z.string().max(48000),
    language: z.string().max(20),
    phrases: z.array(phrase).max(2000).optional(),
  })
  .strict();
const ready = z.object({ ready: z.literal(true) }).strict();

export interface RecognizedUtterance {
  text: string;
  /** The language the engine heard, or the one asked for. */
  language: string;
  /** Each phrase with its times, from a timed session. */
  phrases?: RecognizedPhrase[];
  /** How long recognition took. */
  milliseconds: number;
}

/** The helper with a model loaded, for the utterances of one live session. */
export interface RecognizerSession {
  /** Recognizes one utterance. One at a time: the helper answers in order. */
  recognize(pcm: Uint8Array): Promise<RecognizedUtterance>;
  /** Ends the helper at once. What it was recognizing is given up. */
  close(): void;
  /** Settles when the helper has gone. */
  readonly closed: Promise<void>;
}

export interface RecognizerProgram {
  helper: string;
  library: string;
}

const stopped = () => new Error('Local transcription stopped. Start the live transcript again.');

/**
 * Starts the recognizer helper for a session and waits until its model is loaded. The helper lives
 * until `close`, the signal, a failure or its own exit: no utterance reloads the model, and none
 * outlives the session.
 */
export async function startRecognizerSession(
  program: RecognizerProgram,
  model: string,
  language: SpeechLanguage,
  signal: AbortSignal,
  timed = false,
): Promise<RecognizerSession> {
  signal.throwIfAborted();
  const child = spawn(
    program.helper,
    [program.library, model, language, timed ? 'timed' : 'session'],
    {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: '/usr/bin:/bin' },
    },
  );
  let failure: Error | undefined;
  let ended = false;
  /** Who waits for the helper's next line. */
  let waiting: { resolve(line: string): void; reject(error: Error): void } | undefined;
  let pending = '';
  const lines: string[] = [];

  const end = (error: Error) => {
    failure ??= error;
    if (!ended) child.kill('SIGKILL');
    waiting?.reject(failure);
    waiting = undefined;
  };
  const closed = new Promise<void>((resolve) => {
    child.on('close', () => {
      ended = true;
      end(stopped());
      resolve();
    });
  });
  child.on('error', (error) => end(error));
  child.stdin.on('error', () => {});
  // the engine writes its own notes for every run: read and dropped, so the pipe never fills
  child.stderr.resume();
  // a letter of several bytes can arrive in two parts
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    pending += chunk;
    if (pending.length > lineBytes) {
      end(new Error('The speech engine response exceeded its limit.'));
      return;
    }
    for (;;) {
      const at = pending.indexOf('\n');
      if (at < 0) break;
      const line = pending.slice(0, at);
      pending = pending.slice(at + 1);
      if (waiting) {
        const { resolve } = waiting;
        waiting = undefined;
        resolve(line);
      } else lines.push(line);
    }
  });
  const abort = () => end(signal.reason instanceof Error ? signal.reason : stopped());
  signal.addEventListener('abort', abort, { once: true });
  void closed.then(() => signal.removeEventListener('abort', abort));

  /** The helper's next line, or the reason there will be none. */
  const next = (milliseconds: number, late: string) =>
    new Promise<string>((resolve, reject) => {
      if (failure) return reject(failure);
      const line = lines.shift();
      if (line !== undefined) return resolve(line);
      const timer = setTimeout(() => end(new Error(late)), milliseconds);
      waiting = {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
    });
  const parsed = <Type>(line: string, schema: z.ZodType<Type>): Type => {
    try {
      return schema.parse(JSON.parse(line));
    } catch {
      const error = new Error('The speech engine returned an invalid response.');
      end(error);
      throw error;
    }
  };

  try {
    parsed(
      await next(loadMs, 'The speech model took too long to load. Try a smaller model.'),
      ready,
    );
  } catch (error) {
    // a helper that left before its model was loaded: the model or the engine could not be read
    if (ended && !signal.aborted && failure?.message === stopped().message) {
      throw new Error(
        'The speech model could not be loaded. Choose it again in Settings → Speech.',
      );
    }
    throw error;
  }

  let busy = false;
  return {
    closed,
    close: () => end(stopped()),
    async recognize(pcm) {
      if (failure) throw failure;
      if (busy) throw new Error('The recognizer is still reading the utterance before this one.');
      if (pcm.byteLength < leastBytes || pcm.byteLength > utteranceBytes || pcm.byteLength % 2) {
        throw new Error(
          `An utterance is between 0.1 and ${sessionUtteranceSeconds} seconds of audio.`,
        );
      }
      if (pcmEnergy(pcm) < quiet) return { text: '', language, milliseconds: 0 };
      busy = true;
      const started = Date.now();
      try {
        const header = Buffer.alloc(4);
        header.writeUInt32LE(pcm.byteLength);
        child.stdin.write(header);
        child.stdin.write(pcm);
        const result = parsed(
          await next(utteranceMs, 'Local transcription took too long. Try a smaller model.'),
          answer,
        );
        return {
          text: result.text.trim(),
          language: result.language,
          ...(result.phrases ? { phrases: result.phrases } : {}),
          milliseconds: Date.now() - started,
        };
      } finally {
        busy = false;
      }
    },
  };
}
