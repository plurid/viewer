import { speechSampleRate } from '@/domain/speech/audio-format';

/** The recognizer reads 30 seconds at once: a stretch stays under that. */
const longest = 28;
/** How far back from there the cut may be placed. */
const window = 10;
/** A cut falls in the quietest fifth of a second, between two words. */
const quiet = 0.2;

const bytesFor = (seconds: number) => Math.round(speechSampleRate * seconds) * 2;

export interface Stretch {
  /** Seconds from where reading began. */
  start: number;
  end: number;
  pcm: Buffer;
}

/** Where to cut `pcm`, in bytes: the middle of the quietest moment near its end. */
function quietest(pcm: Buffer): number {
  const step = bytesFor(quiet / 10);
  const steps = 10;
  const from = pcm.byteLength - bytesFor(window);
  const levels: number[] = [];
  for (let offset = from; offset + step <= pcm.byteLength; offset += step) {
    let sum = 0;
    for (let at = offset; at < offset + step; at += 2) sum += pcm.readInt16LE(at) ** 2;
    levels.push(sum);
  }
  let best = Infinity;
  let found = levels.length - steps;
  let sum = 0;
  for (const [index, level] of levels.entries()) {
    sum += level - (index >= steps ? levels[index - steps]! : 0);
    // the latest of equally quiet moments: longer stretches are read better
    if (index >= steps - 1 && sum <= best) {
      best = sum;
      found = index - steps + 1;
    }
  }
  return from + (found + steps / 2) * step;
}

/**
 * Cuts a recording into stretches for the recognizer. Everything is kept: a file may have music
 * under its speech, which a cut by level, as a live transcript does, would take for the room.
 */
export class RecordingStretches {
  private held: Buffer[] = [];
  private size = 0;
  private position = 0;

  private cut(at: number): Stretch {
    const pcm = Buffer.concat(this.held);
    const start = this.position / speechSampleRate / 2;
    this.position += at;
    this.held = at < pcm.byteLength ? [pcm.subarray(at)] : [];
    this.size = pcm.byteLength - at;
    return { start, end: this.position / speechSampleRate / 2, pcm: pcm.subarray(0, at) };
  }

  *push(pcm: Buffer): Generator<Stretch> {
    this.held.push(pcm);
    this.size += pcm.byteLength;
    const most = bytesFor(longest);
    while (this.size >= most) {
      const all = Buffer.concat(this.held);
      this.held = [all];
      yield this.cut(quietest(all.subarray(0, most)));
    }
  }

  /** What is left at the end of the recording. */
  rest(): Stretch | undefined {
    const whole = this.size - (this.size % 2);
    return whole ? this.cut(whole) : undefined;
  }
}
