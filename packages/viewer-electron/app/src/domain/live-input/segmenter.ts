import { speechSampleRate } from '@/domain/speech/audio-format';

/**
 * How live speech is cut into utterances (docs/research/media-inputs.md). The lookback and the
 * length bounds are the plan's; the rest are first values, to be tuned on recordings.
 */
export const segmenterLimits = {
  /** One measured frame. */
  frameMs: 20,
  /** Audio kept from before speech was noticed, so a first consonant is not cut. */
  lookbackMs: 350,
  /** Quiet that ends an utterance. */
  silenceMs: 600,
  /** An utterance is at least this long, counting the quiet after it. */
  minimumMs: 1500,
  /** An utterance still going at this length is cut. */
  maximumMs: 8000,
  /** How far back from that length the cut may be placed, at the quietest frame there. */
  splitWindowMs: 2000,
  /** The least speech an utterance holds: less is a click or a cough, and is dropped. */
  speechMs: 120,
  /** A level, of full scale, under which a frame is never speech. */
  floor: 0.008,
  /** A frame is speech when its level is this many times the room's. */
  ratio: 3,
  /** How fast the room's level follows a quieter frame, and a louder one. */
  roomFalls: 0.5,
  roomRises: 0.002,
} as const;

export type SegmenterLimits = { readonly [Key in keyof typeof segmenterLimits]: number };

/** A stretch of speech, ready for a recognizer. */
export interface SpeechUtterance {
  /** Seconds from the start of the stream. */
  start: number;
  end: number;
  /** Mono signed little-endian 16-bit PCM at the stream's rate. */
  pcm: Uint8Array;
  /** Cut at the length limit: what follows may continue the same sentence. */
  split: boolean;
}

interface Frame {
  bytes: Uint8Array;
  level: number;
  speech: boolean;
}

interface Open {
  /** The index of its first frame in the stream. */
  first: number;
  frames: Frame[];
}

/** The level of one frame: the root mean square of its samples, of full scale. */
function frameLevel(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let sum = 0;
  for (let offset = 0; offset + 1 < bytes.byteLength; offset += 2) {
    sum += (view.getInt16(offset, true) / 32768) ** 2;
  }
  return Math.sqrt(sum / Math.max(1, Math.floor(bytes.byteLength / 2)));
}

function joined(frames: readonly Frame[], tail?: Uint8Array): Uint8Array {
  const size = frames.reduce((total, frame) => total + frame.bytes.byteLength, 0);
  const pcm = new Uint8Array(size + (tail?.byteLength ?? 0));
  let offset = 0;
  for (const frame of frames) {
    pcm.set(frame.bytes, offset);
    offset += frame.bytes.byteLength;
  }
  if (tail) {
    pcm.set(tail, offset);
  }
  return pcm;
}

/**
 * Cuts a live stream of PCM into utterances by its level: speech starts when a frame stands out
 * from the room, and ends after a quiet. It holds one utterance at most, so its memory is bounded
 * by the length limit, and it keeps nothing of the stream between utterances but the lookback.
 */
export class SpeechSegmenter {
  private readonly frameBytes: number;
  private readonly lookbackFrames: number;
  private partial = new Uint8Array(0);
  private position = 0;
  /** The room's level as learned so far: a quiet room, until the stream says otherwise. */
  private room: number;
  private recent: Frame[] = [];
  private open: Open | undefined;

  constructor(
    private readonly rate: number = speechSampleRate,
    private readonly limits: SegmenterLimits = segmenterLimits,
  ) {
    if (!Number.isInteger(rate) || rate < 8000 || rate > 192000) {
      throw new Error('Unsupported sample rate.');
    }
    this.room = limits.floor / limits.ratio;
    this.frameBytes = Math.round((rate * limits.frameMs) / 1000) * 2;
    this.lookbackFrames = Math.ceil(limits.lookbackMs / limits.frameMs);
  }

  private frames(ms: number): number {
    return Math.ceil(ms / this.limits.frameMs);
  }

  private seconds(frames: number): number {
    return (frames * this.frameBytes) / 2 / this.rate;
  }

  /** Whether a frame stands out from the room, whose level follows the quietest frames. */
  private hears(level: number): boolean {
    // down at once with a quieter frame, up slowly: the gaps in speech keep it at the room's
    // level, and a sound that never dips becomes the room after a few seconds
    const pace = level < this.room ? this.limits.roomFalls : this.limits.roomRises;
    this.room += (level - this.room) * pace;
    return level > Math.max(this.limits.floor, this.room * this.limits.ratio);
  }

  private utterance(open: Open, frames: Frame[], split: boolean, tail?: Uint8Array) {
    const spoken = frames.filter((frame) => frame.speech).length;
    if (spoken * this.limits.frameMs < this.limits.speechMs) {
      return undefined;
    }
    const pcm = joined(frames, tail);
    const start = this.seconds(open.first);
    return { start, end: start + pcm.byteLength / 2 / this.rate, pcm, split };
  }

  /** The frames after an utterance that the next one may begin with. */
  private keep(frames: readonly Frame[]): void {
    this.recent = frames.slice(-this.lookbackFrames);
  }

  private take(frame: Frame, found: SpeechUtterance[]): void {
    const open = this.open;
    if (!open) {
      if (!frame.speech) {
        this.recent.push(frame);
        if (this.recent.length > this.lookbackFrames) {
          this.recent.shift();
        }
        return;
      }
      this.open = { first: this.position - this.recent.length, frames: [...this.recent, frame] };
      this.recent = [];
      return;
    }
    open.frames.push(frame);
    const length = open.frames.length;
    let quiet = 0;
    while (quiet < length && !open.frames[length - 1 - quiet]!.speech) {
      quiet++;
    }
    if (
      quiet >= this.frames(this.limits.silenceMs) &&
      length >= this.frames(this.limits.minimumMs)
    ) {
      const done = this.utterance(open, open.frames, false);
      if (done) {
        found.push(done);
      }
      this.open = undefined;
      this.keep(open.frames);
      return;
    }
    if (length < this.frames(this.limits.maximumMs)) {
      return;
    }
    // still going at the limit: cut at the quietest recent frame, and go on from there
    const from = Math.max(1, length - this.frames(this.limits.splitWindowMs));
    let cut = from;
    for (let index = from; index < length; index++) {
      if (open.frames[index]!.level <= open.frames[cut]!.level) {
        cut = index;
      }
    }
    const head = open.frames.slice(0, cut + 1);
    const rest = open.frames.slice(cut + 1);
    const done = this.utterance(open, head, true);
    if (done) {
      found.push(done);
    }
    if (rest.some((item) => item.speech)) {
      this.open = { first: open.first + head.length, frames: rest };
    } else {
      this.open = undefined;
      this.keep(rest);
    }
  }

  /** Takes the next audio of the stream and gives the utterances it completed. */
  push(pcm: Uint8Array): SpeechUtterance[] {
    const found: SpeechUtterance[] = [];
    let bytes = pcm;
    if (this.partial.byteLength) {
      bytes = new Uint8Array(this.partial.byteLength + pcm.byteLength);
      bytes.set(this.partial);
      bytes.set(pcm, this.partial.byteLength);
    }
    let offset = 0;
    for (; offset + this.frameBytes <= bytes.byteLength; offset += this.frameBytes) {
      // a copy: the caller's buffer may be reused for the next chunk
      const frame = bytes.slice(offset, offset + this.frameBytes);
      const level = frameLevel(frame);
      this.take({ bytes: frame, level, speech: this.hears(level) }, found);
      this.position++;
    }
    this.partial = bytes.slice(offset);
    return found;
  }

  /** The stream ended: gives the utterance under way, however short, and starts over. */
  flush(): SpeechUtterance[] {
    const open = this.open;
    // whole samples only: a stream that ends inside a sample loses that half
    const tail = this.partial.subarray(0, this.partial.byteLength - (this.partial.byteLength % 2));
    const done = open && this.utterance(open, open.frames, false, tail);
    this.partial = new Uint8Array(0);
    this.position = 0;
    this.room = this.limits.floor / this.limits.ratio;
    this.recent = [];
    this.open = undefined;
    return done ? [done] : [];
  }

  /** Whether an utterance is under way: speech was heard and has not ended. */
  get speaking(): boolean {
    return !!this.open;
  }

  /** The bytes held now: the utterance under way, the lookback and an incomplete frame. */
  get heldBytes(): number {
    const frames = (this.open?.frames.length ?? 0) + this.recent.length;
    return frames * this.frameBytes + this.partial.byteLength;
  }
}
