import { UtteranceBacklog } from '../../domain/live-input/backlog';
import { SpeechSegmenter } from '../../domain/live-input/segmenter';
import type { SpeechUtterance } from '../../domain/live-input/segmenter';
import { spokenText, transcriptLimits, transcriptRoom } from '../../domain/live-input/transcript';
import type {
  TranscriptEntry,
  TranscriptGap,
  TranscriptLimits,
} from '../../domain/live-input/transcript';
import { errorMessage } from '../../domain/errors';
import { speechSampleRate } from '../../domain/speech/audio-format';
import type { LiveRecognitionState, SpeechLiveEvent } from '../../domain/speech/live';
import type { RecognizerSession } from './recognizer-session';

export const liveTranscriptFull =
  'This transcript is full. Save it, then start a new one to continue.';

/**
 * One live session from audio to transcript: the stream is cut into utterances, those wait in a
 * bounded backlog, and a recognizer with its model loaded reads them in order. Audio is held only
 * until its utterance is recognized or skipped, and nothing is written anywhere.
 */
export class LiveTranscript {
  private segmenter = new SpeechSegmenter(speechSampleRate);
  private backlog = new UtteranceBacklog(speechSampleRate);
  private pumping: Promise<void> | undefined;
  private recognizing = false;
  private over = false;
  /** What was told so far, for the transcript's limits: the window holds the transcript itself. */
  private entries = 0;
  private characters = 0;
  /** The utterance recognized last was cut at the length limit. */
  private split = false;
  /** Speech skipped while an utterance was read: told after its line, where it was in time. */
  private gaps: TranscriptGap[] = [];

  constructor(
    readonly id: string,
    private recognizer: Pick<RecognizerSession, 'recognize' | 'close'>,
    private tell: (event: SpeechLiveEvent) => void,
    private limits: TranscriptLimits = transcriptLimits,
  ) {}

  get ended(): boolean {
    return this.over;
  }

  private state(): LiveRecognitionState {
    const backlog = this.backlog.state();
    return {
      recognizing: this.recognizing,
      waitingSeconds: Math.round(backlog.seconds * 10) / 10,
      behind: backlog.behind,
      skippedSeconds: Math.round(backlog.skippedSeconds * 10) / 10,
    };
  }

  /** Tells an entry when the transcript has room; ends the session when it has none. */
  private entry(entry: TranscriptEntry): void {
    const room = transcriptRoom(this.entries, this.characters, entry, this.limits);
    if (!room.fits) {
      this.end(liveTranscriptFull);
      return;
    }
    this.entries += 1;
    this.characters = room.characters;
    this.tell(
      entry.kind === 'line'
        ? { id: this.id, kind: 'line', line: entry }
        : { id: this.id, kind: 'gap', gap: entry },
    );
  }

  private add(utterances: SpeechUtterance[]): void {
    for (const utterance of utterances) {
      for (const gap of this.backlog.add(utterance)) {
        this.gaps.push({ kind: 'gap', start: gap.start, end: gap.end });
      }
    }
    // what was skipped comes after the utterance being read: its line is told first
    if (!this.recognizing) this.tellGaps();
    // the pump reports its own failure by ending the session
    if (!this.over && utterances.length) void this.pump();
  }

  private tellGaps(): void {
    for (const gap of this.gaps.splice(0)) {
      this.entry(gap);
      // what follows a gap does not continue the sentence before it
      this.split = false;
    }
  }

  /** Recognizes what waits, oldest first, one utterance at a time. */
  private pump(): Promise<void> {
    return (this.pumping ??= (async () => {
      try {
        for (;;) {
          const utterance = this.over ? undefined : this.backlog.take();
          if (!utterance) break;
          this.recognizing = true;
          this.tell({ id: this.id, kind: 'state', state: this.state() });
          const heard = await this.recognizer.recognize(utterance.pcm);
          if (this.over) break;
          const text = spokenText(heard.text);
          if (text) {
            this.entry({
              kind: 'line',
              start: utterance.start,
              end: utterance.end,
              text,
              language: heard.language,
              continues: this.split,
            });
          }
          // silence between two halves of a sentence does not join them
          this.split = !!text && utterance.split;
          this.tellGaps();
        }
      } catch (error) {
        this.end(errorMessage(error));
      } finally {
        this.recognizing = false;
        this.pumping = undefined;
        if (!this.over) this.tell({ id: this.id, kind: 'state', state: this.state() });
      }
    })());
  }

  /** The next audio of the stream. */
  push(pcm: Uint8Array): void {
    if (this.over) return;
    this.add(this.segmenter.push(pcm));
  }

  /**
   * The person stopped: no more audio comes. The utterance under way and those waiting are still
   * recognized, then the session ends.
   */
  async finish(): Promise<void> {
    if (this.over) return;
    this.add(this.segmenter.flush());
    while (this.pumping) await this.pumping;
    // an utterance may have been added while the last one was read
    if (!this.over && this.backlog.state().waiting) await this.pump();
    this.end();
  }

  /** Ends the session now: what waits is let go, and the recognizer stops. */
  end(reason?: string): void {
    if (this.over) return;
    this.over = true;
    this.gaps = [];
    this.backlog.clear();
    this.segmenter.flush();
    this.recognizer.close();
    this.tell({ id: this.id, kind: 'ended', ...(reason ? { reason } : {}) });
  }
}
