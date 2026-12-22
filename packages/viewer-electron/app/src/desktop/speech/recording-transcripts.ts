import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { errorMessage } from '@/domain/errors';
import type { MediaInfo } from '@/domain/media/documents';
import type { SpeechLanguage } from '@/domain/speech/recognition';
import { recordingLimits, recordingLines } from '@/domain/speech/recordings';
import type { SpeechRecordingEvent, SpeechRecordingStart } from '@/domain/speech/recordings';
import type { SpeechModels } from './models';
import { recordingAudio } from './recording-audio';
import { RecordingStretches } from './recording-stretches';
import type { Stretch } from './recording-stretches';
import type { RecognizerSession } from './recognizer-session';
import type { SpeechRuntime } from './runtime';

interface Ports {
  /** Refuses a file the window may not read. */
  access(file: string): Promise<unknown>;
  probe(file: string, signal: AbortSignal): Promise<MediaInfo>;
  ffmpeg: string;
  tell(owner: number, event: SpeechRecordingEvent): void;
  decode?: typeof recordingAudio;
}
interface Work {
  id: string;
  owner: number;
  controller: AbortController;
  done?: Promise<void>;
}
export interface RecordingRequest {
  id: string;
  path: string;
  /** Seconds into the recording: where an earlier transcription stopped. */
  from: number;
}

/** A tenth of a second: the recognizer takes no less. */
const leastBytes = 3200;

/**
 * Writes what is said in a recording, for its subtitles: decoded a piece at a time, recognized on
 * this Mac by the selected model, and told to the window line by line. One at a time in the whole
 * app, for a person only. Neither sound nor text is written anywhere (ADR 0038).
 */
export class RecordingTranscripts {
  private work?: Work;
  constructor(
    private models: Pick<SpeechModels, 'selectedFile' | 'validateSelection'>,
    private runtime: Pick<SpeechRuntime, 'status' | 'session'>,
    private ports: Ports,
  ) {}

  async begin(
    owner: number,
    request: RecordingRequest,
    language: SpeechLanguage,
  ): Promise<SpeechRecordingStart> {
    if (this.work)
      throw new Error(
        this.work.owner === owner
          ? 'Another recording is being transcribed. Stop it, or wait until it is done.'
          : 'A recording is being transcribed in another window. Stop it, or wait until it is done.',
      );
    const work: Work = { id: request.id, owner, controller: new AbortController() };
    const { signal } = work.controller;
    // reserved before any asynchronous work, so a Stop during the wait starts nothing late
    this.work = work;
    let handle: FileHandle | undefined;
    let recognizer: RecognizerSession | undefined;
    try {
      await this.ports.access(request.path);
      const status = await this.runtime.status();
      if (!status.recognitionAvailable) throw new Error(status.reason);
      const selected = await this.models.selectedFile();
      signal.throwIfAborted();
      const media = await this.ports.probe(request.path, signal);
      if (!media.audio) throw new Error('This recording has no sound.');
      const duration = Math.min(media.duration, recordingLimits.seconds);
      if (request.from >= duration) throw new Error('This recording is transcribed to its end.');
      handle = await open(
        request.path,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      recognizer = await this.runtime.session(selected.file, language, signal, true);
      await this.models.validateSelection(selected.recordID);
      signal.throwIfAborted();
      const partial = duration < media.duration;
      const reading = { request, handle, recognizer, duration, partial };
      work.done = this.read(work, reading);
      return { id: work.id, duration: media.duration, language, model: selected.model };
    } catch (error) {
      recognizer?.close();
      await handle?.close();
      if (this.work === work) this.work = undefined;
      if (signal.aborted) throw new Error('The transcription was stopped.', { cause: error });
      throw error;
    }
  }

  private async read(
    work: Work,
    reading: {
      request: RecordingRequest;
      handle: FileHandle;
      recognizer: RecognizerSession;
      duration: number;
      /** The recording is longer than what is read. */
      partial: boolean;
    },
  ): Promise<void> {
    const { request, handle, recognizer, duration, partial } = reading;
    const { signal } = work.controller;
    const stretches = new RecordingStretches();
    let count = 0;
    let heard = false;
    const recognize = async (stretch: Stretch) => {
      if (stretch.pcm.byteLength < leastBytes) return;
      const result = await recognizer.recognize(stretch.pcm);
      signal.throwIfAborted();
      const start = Math.round((request.from + stretch.start) * 1000);
      const end = Math.round((request.from + stretch.end) * 1000);
      const lines = recordingLines(result.phrases ?? [], start, end);
      count += lines.length;
      if (count > recordingLimits.lines)
        throw new Error('These subtitles are full. Save them before going on.');
      this.ports.tell(work.owner, { id: work.id, kind: 'heard', seconds: end / 1000, lines });
    };
    let reason: string | undefined;
    try {
      const audio = (this.ports.decode ?? recordingAudio)(
        this.ports.ffmpeg,
        { file: request.path, handle, from: request.from, seconds: duration - request.from },
        signal,
      );
      for await (const pcm of audio) {
        heard = true;
        for (const stretch of stretches.push(pcm)) await recognize(stretch);
      }
      const rest = stretches.rest();
      if (rest) await recognize(rest);
      if (!heard) reason = 'Viewer couldn’t read this recording’s sound.';
      else if (partial) reason = 'Viewer transcribes the first 6 hours of a recording.';
    } catch (error) {
      reason = errorMessage(error);
    } finally {
      recognizer.close();
      await handle.close().catch(() => {});
      if (this.work === work) this.work = undefined;
    }
    // a person's own Stop needs no explanation, and its window already knows
    if (!signal.aborted)
      this.ports.tell(work.owner, { id: work.id, kind: 'ended', ...(reason ? { reason } : {}) });
  }

  /** Ends a transcription now. What was told so far stays with the window. */
  async stop(owner: number, id?: string): Promise<void> {
    const work = this.work;
    if (!work || (id !== undefined && work.id !== id)) return;
    if (work.owner !== owner) {
      if (id === undefined) return;
      throw new Error('This transcription belongs to another window.');
    }
    work.controller.abort(new Error('The transcription was stopped.'));
    // one still being prepared lets go of everything itself, and must not hold back the next
    if (!work.done) this.work = undefined;
    await work.done;
  }

  async close(): Promise<void> {
    if (this.work) await this.stop(this.work.owner);
  }
}
