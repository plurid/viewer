import type { SpeechUtterance } from './segmenter';

/**
 * How much speech may wait for a recognizer that is slower than the speaker
 * (docs/research/media-inputs.md). The held and joined lengths are the plan's; when recognition
 * counts as behind is a first value.
 */
export const backlogLimits = {
  /** The most audio that waits, in seconds: older audio is skipped past this. */
  heldSeconds: 90,
  /** Waiting utterances are joined into one of at most this many seconds. */
  joinedSeconds: 25,
  /** With more than this many seconds waiting, recognition is behind live audio. */
  behindSeconds: 10,
} as const;

export type BacklogLimits = { readonly [Key in keyof typeof backlogLimits]: number };

/** A stretch of the stream that was not recognized, for the transcript to show as a gap. */
export interface SkippedSpan {
  start: number;
  end: number;
}

export interface BacklogState {
  /** Utterances waiting, after joining. */
  waiting: number;
  /** Seconds of audio waiting. */
  seconds: number;
  /** Recognition is behind live audio: say so, and suggest a smaller model or a pause. */
  behind: boolean;
  /** Seconds of audio skipped since the session began. */
  skippedSeconds: number;
}

interface Waiting {
  utterance: SpeechUtterance;
  /** Seconds of audio it holds: less than its span when it was joined across a quiet. */
  seconds: number;
}

/**
 * The speech waiting for a recognizer, in order. A recognizer that keeps up takes each utterance as
 * it arrives. One that falls behind finds the waiting ones joined, so it catches up in fewer runs,
 * and past the held limit the oldest are skipped: memory never grows with the delay.
 */
export class UtteranceBacklog {
  private queue: Waiting[] = [];
  private skipped = 0;

  constructor(
    private readonly rate: number,
    private readonly limits: BacklogLimits = backlogLimits,
  ) {
    if (!Number.isInteger(rate) || rate <= 0) {
      throw new Error('Unsupported sample rate.');
    }
  }

  private held(): number {
    return this.queue.reduce((total, item) => total + item.seconds, 0);
  }

  /** Adds an utterance, and gives the spans that had to be skipped to stay within the limit. */
  add(utterance: SpeechUtterance): SkippedSpan[] {
    const seconds = utterance.pcm.byteLength / 2 / this.rate;
    const last = this.queue.at(-1);
    if (last && last.seconds + seconds <= this.limits.joinedSeconds) {
      const pcm = new Uint8Array(last.utterance.pcm.byteLength + utterance.pcm.byteLength);
      pcm.set(last.utterance.pcm);
      pcm.set(utterance.pcm, last.utterance.pcm.byteLength);
      last.utterance = {
        start: last.utterance.start,
        end: utterance.end,
        pcm,
        split: utterance.split,
      };
      last.seconds += seconds;
    } else {
      this.queue.push({ utterance, seconds });
    }
    const gaps: SkippedSpan[] = [];
    // the newest is kept even when it alone is over the limit: the stream stays live
    while (this.queue.length > 1 && this.held() > this.limits.heldSeconds) {
      const dropped = this.queue.shift()!;
      this.skipped += dropped.seconds;
      gaps.push({ start: dropped.utterance.start, end: dropped.utterance.end });
    }
    return gaps;
  }

  /** The next utterance for the recognizer, oldest first. */
  take(): SpeechUtterance | undefined {
    return this.queue.shift()?.utterance;
  }

  /** Lets go of everything waiting: the session stopped. */
  clear(): void {
    this.queue = [];
  }

  state(): BacklogState {
    const seconds = this.held();
    return {
      waiting: this.queue.length,
      seconds,
      behind: seconds > this.limits.behindSeconds,
      skippedSeconds: this.skipped,
    };
  }
}
