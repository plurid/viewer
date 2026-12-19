import { describe, expect, it } from 'vitest';
import { UtteranceBacklog, backlogLimits } from '../src/domain/live-input/backlog';
import { SpeechSegmenter, segmenterLimits } from '../src/domain/live-input/segmenter';
import type { SpeechUtterance } from '../src/domain/live-input/segmenter';

const rate = 16000;
const samples = (seconds: number, at = rate) => Math.round(seconds * at);

/** A steady voice-like tone at `level` of full scale (its root mean square). */
function tone(seconds: number, level = 0.2, at = rate): Int16Array {
  const out = new Int16Array(samples(seconds, at));
  const peak = level * Math.SQRT2 * 32767;
  for (let index = 0; index < out.length; index++) {
    out[index] = Math.round(peak * Math.sin((2 * Math.PI * 220 * index) / at));
  }
  return out;
}
/** Room sound at `level`: the same small wave each time, so a run repeats. */
function room(seconds: number, level = 0.001, at = rate): Int16Array {
  const out = new Int16Array(samples(seconds, at));
  const peak = level * Math.SQRT2 * 32767;
  for (let index = 0; index < out.length; index++) {
    out[index] = Math.round(peak * Math.sin((2 * Math.PI * 50 * index) / at));
  }
  return out;
}
/** Speech as its level goes: syllables of 180 ms, each followed by a 40 ms dip to `dip`. */
function speech(seconds: number, dip = 0.001, level = 0.2): Int16Array {
  const out = new Int16Array(samples(seconds));
  const syllable = [...tone(0.18, level), ...tone(0.04, dip)];
  for (let index = 0; index < out.length; index++) {
    out[index] = syllable[index % syllable.length]!;
  }
  return out;
}
function stream(...parts: Int16Array[]): Uint8Array {
  const all = new Int16Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    all.set(part, offset);
    offset += part.length;
  }
  return new Uint8Array(all.buffer);
}
/** Runs a whole stream through a new segmenter, in chunks of `chunk` bytes, then ends it. */
function segment(pcm: Uint8Array, chunk = pcm.byteLength, at = rate): SpeechUtterance[] {
  const segmenter = new SpeechSegmenter(at);
  const found: SpeechUtterance[] = [];
  for (let offset = 0; offset < pcm.byteLength; offset += chunk) {
    found.push(...segmenter.push(pcm.subarray(offset, offset + chunk)));
  }
  found.push(...segmenter.flush());
  return found;
}
const spans = (found: SpeechUtterance[]) =>
  found.map((item) => [Number(item.start.toFixed(2)), Number(item.end.toFixed(2)), item.split]);
const utterance = (start: number, seconds: number, split = false): SpeechUtterance => ({
  start,
  end: start + seconds,
  pcm: new Uint8Array(samples(seconds) * 2).fill(start % 250),
  split,
});

describe('cutting live speech into utterances', () => {
  it('finds a sentence between two quiets, from a little before it to the quiet that ends it', () => {
    const found = segment(stream(room(1), tone(2), room(2)));
    // 18 frames of lookback before the first heard frame; 600 ms of quiet after the last
    expect(spans(found)).toEqual([[0.64, 3.6, false]]);
    const [only] = found;
    expect(only!.pcm.byteLength).toBe(samples(3.6 - 0.64) * 2);
    // the audio is the stream's own, not a copy from elsewhere in it
    const whole = stream(room(1), tone(2), room(2));
    expect(only!.pcm).toEqual(whole.subarray(samples(0.64) * 2, samples(3.6) * 2));
    expect(segmenterLimits.lookbackMs).toBe(350);
  });

  it('gives the same utterances however the stream is cut into chunks', () => {
    const pcm = stream(room(0.7), tone(1.2), room(0.9), tone(2.4), room(1.5));
    const whole = segment(pcm);
    expect(whole).toHaveLength(2);
    // 333 and 1 split samples across chunks; 640 is exactly one frame
    for (const chunk of [1, 333, 640, 4096]) {
      expect(segment(pcm, chunk), `chunks of ${chunk}`).toEqual(whole);
    }
  });

  it('keeps a short word, with the quiet after it, as an utterance of the least length', () => {
    const found = segment(stream(room(1), tone(0.4), room(3)));
    expect(spans(found)).toEqual([[0.64, 2.14, false]]);
    expect(segmenterLimits.minimumMs).toBe(1500);
  });

  it('drops a click', () => {
    expect(segment(stream(room(1), tone(0.06), room(3)))).toEqual([]);
    // and the same sound long enough to be a word is kept
    expect(segment(stream(room(1), tone(0.14), room(3)))).toHaveLength(1);
  });

  it('keeps a pause inside a sentence, and ends the sentence at a longer one', () => {
    const paused = segment(stream(room(1), tone(1), room(0.3), tone(1), room(2)));
    expect(spans(paused)).toEqual([[0.64, 3.9, false]]);
    const ended = segment(stream(room(1), tone(1), room(1), tone(1), room(2)));
    expect(spans(ended)).toEqual([
      [0.64, 2.6, false],
      [2.64, 4.6, false],
    ]);
  });

  it('cuts speech that goes on at the length limit, losing and repeating nothing', () => {
    const pcm = stream(room(1), speech(20), room(2));
    const found = segment(pcm);
    expect(found.length).toBeGreaterThanOrEqual(3);
    for (const item of found) {
      expect(item.end - item.start).toBeLessThanOrEqual(segmenterLimits.maximumMs / 1000);
    }
    // each part starts where the one before ended
    for (let index = 1; index < found.length; index++) {
      expect(found[index]!.start).toBeCloseTo(found[index - 1]!.end, 6);
    }
    expect(found.map((item) => item.split)).toEqual([...found.slice(0, -1).map(() => true), false]);
    const joined = new Uint8Array(found.reduce((total, item) => total + item.pcm.byteLength, 0));
    let offset = 0;
    for (const item of found) {
      joined.set(item.pcm, offset);
      offset += item.pcm.byteLength;
    }
    expect(joined).toEqual(
      pcm.subarray(samples(found[0]!.start) * 2, samples(found.at(-1)!.end) * 2),
    );
    expect(segmenterLimits.maximumMs).toBe(8000);
  });

  it('places the cut at the quietest moment of the last two seconds', () => {
    // syllables with shallow dips, and one breath of 100 ms, too short to end the sentence,
    // from 7.0 s to 7.1 s of the stream: the limit falls at 8.14 s
    const found = segment(
      stream(room(0.5), speech(6.5, 0.03), room(0.1), speech(6, 0.03), room(2)),
    );
    expect(found[0]!.split).toBe(true);
    expect(found[0]!.start).toBeCloseTo(0.14, 6);
    // at the end of the breath, so the next part starts on speech
    expect(found[0]!.end).toBeCloseTo(7.1, 6);
    expect(found[1]!.start).toBeCloseTo(7.1, 6);
  });

  it('learns the room: a steady hum stops counting as speech, and speech over it is found', () => {
    const segmenter = new SpeechSegmenter(rate);
    const hum = () => new Uint8Array(room(10, 0.02).buffer);
    // a loud room is taken for speech at first, for a few seconds at most
    const early = segmenter.push(hum());
    for (const item of early) {
      expect(item.end).toBeLessThan(6);
    }
    expect(segmenter.push(hum())).toEqual([]);
    expect(segmenter.speaking).toBe(false);
    const spoken = [...segmenter.push(stream(tone(2, 0.25), room(2, 0.02))), ...segmenter.flush()];
    expect(spoken).toHaveLength(1);
    expect(spoken[0]!.start).toBeGreaterThan(19.5);
    expect(spoken[0]!.start).toBeLessThanOrEqual(20);
  });

  it('takes a sound that never dips for the room after a few seconds, not for speech', () => {
    // a held note: heard at first, then learned as the level of the room
    const found = segment(stream(room(1), tone(30), room(2)));
    expect(found).toHaveLength(1);
    expect(found[0]!.end).toBeGreaterThan(3);
    expect(found[0]!.end).toBeLessThan(7);
  });

  it('hears speech already under way when the stream starts', () => {
    const found = segment(stream(tone(2), room(2)));
    expect(spans(found)).toEqual([[0, 2.6, false]]);
  });

  it('never counts a frame under the floor as speech, however quiet the room', () => {
    // a whisper of a level under the floor, in a silent room
    expect(segment(stream(room(2, 0), tone(2, 0.006), room(2, 0)))).toEqual([]);
    expect(segment(stream(room(2, 0), tone(2, 0.012), room(2, 0)))).toHaveLength(1);
  });

  it('gives what is under way when the stream ends, however short, and starts over', () => {
    const segmenter = new SpeechSegmenter(rate);
    expect(segmenter.push(stream(room(1), tone(0.5)))).toEqual([]);
    expect(segmenter.speaking).toBe(true);
    const [ended] = segmenter.flush();
    expect([ended!.start, ended!.end].map((value) => Number(value.toFixed(2)))).toEqual([
      0.64, 1.5,
    ]);
    expect(segmenter.speaking).toBe(false);
    expect(segmenter.heldBytes).toBe(0);
    expect(segmenter.flush()).toEqual([]);
    // the next stream is timed from its own start
    const again = [...segmenter.push(stream(room(1), tone(2), room(2))), ...segmenter.flush()];
    expect(spans(again)).toEqual([[0.64, 3.6, false]]);
    // a click under way at the end is still a click
    expect(segment(stream(room(1), tone(0.06)))).toEqual([]);
  });

  it('keeps the last whole samples of a stream that ends inside a frame', () => {
    const pcm = stream(room(1), tone(1.005));
    const [only] = segment(pcm);
    expect(only!.end).toBeCloseTo(2.005, 6);
    expect(only!.pcm.byteLength % 2).toBe(0);
    // and half a sample at the very end is not given as one
    const [odd] = segment(pcm.subarray(0, pcm.byteLength - 1));
    expect(odd!.pcm.byteLength).toBe(only!.pcm.byteLength - 2);
  });

  it('holds one utterance at most, however long the speech', () => {
    const segmenter = new SpeechSegmenter(rate);
    const second = new Uint8Array(speech(1).buffer);
    const most = (segmenterLimits.maximumMs + segmenterLimits.lookbackMs + 40) * (rate / 1000) * 2;
    for (let elapsed = 0; elapsed < 120; elapsed++) {
      segmenter.push(second);
      expect(segmenter.heldBytes).toBeLessThanOrEqual(most);
    }
  });

  it('gives audio of its own: the caller may reuse the buffer it pushed', () => {
    const segmenter = new SpeechSegmenter(rate);
    const pcm = stream(room(1), tone(2), room(2));
    const expected = pcm.slice(samples(0.64) * 2, samples(3.6) * 2);
    // one buffer, filled again for each chunk, as a capture does: the sentence spans two fills
    const half = samples(2) * 2;
    const buffer = new Uint8Array(pcm.byteLength - half);
    buffer.set(pcm.subarray(0, half));
    expect(segmenter.push(buffer.subarray(0, half))).toEqual([]);
    buffer.set(pcm.subarray(half));
    const found = segmenter.push(buffer);
    buffer.fill(0);
    expect(found[0]!.pcm).toEqual(expected);
  });

  it('measures in the stream’s own rate, and refuses a rate that is none', () => {
    const at = 48000;
    const pcm = stream(room(1, 0.001, at), tone(2, 0.2, at), room(2, 0.001, at));
    expect(spans(segment(pcm, 4801, at))).toEqual([[0.64, 3.6, false]]);
    for (const bad of [0, 4000, 16000.5, 384000, Number.NaN]) {
      expect(() => new SpeechSegmenter(bad), String(bad)).toThrow('Unsupported sample rate.');
    }
  });
});

describe('speech waiting for a recognizer', () => {
  it('hands each utterance on as it comes while the recognizer keeps up', () => {
    const backlog = new UtteranceBacklog(rate);
    const first = utterance(1, 3);
    expect(backlog.add(first)).toEqual([]);
    expect(backlog.state()).toEqual({ waiting: 1, seconds: 3, behind: false, skippedSeconds: 0 });
    expect(backlog.take()).toBe(first);
    expect(backlog.take()).toBeUndefined();
    expect(backlog.state()).toEqual({ waiting: 0, seconds: 0, behind: false, skippedSeconds: 0 });
  });

  it('joins the ones that wait, up to 25 seconds, in order', () => {
    const backlog = new UtteranceBacklog(rate);
    backlog.add(utterance(0, 6));
    backlog.add(utterance(7, 6));
    backlog.add(utterance(14, 6, true));
    expect(backlog.state()).toMatchObject({ waiting: 1, seconds: 18 });
    // an eight-second one would make 26: it waits by itself
    backlog.add(utterance(21, 8));
    expect(backlog.state()).toMatchObject({ waiting: 2, seconds: 26 });
    const joined = backlog.take()!;
    expect([joined.start, joined.end, joined.split]).toEqual([0, 20, true]);
    expect(joined.pcm.byteLength).toBe(samples(18) * 2);
    // the first one's audio, then the second's, then the third's
    expect([joined.pcm[0], joined.pcm[samples(6) * 2], joined.pcm[samples(12) * 2]]).toEqual([
      0, 7, 14,
    ]);
    expect(backlog.take()).toMatchObject({ start: 21, end: 29, split: false });
    expect(backlogLimits.joinedSeconds).toBe(25);
  });

  it('says recognition is behind once more than ten seconds wait', () => {
    const backlog = new UtteranceBacklog(rate);
    backlog.add(utterance(0, 5));
    backlog.add(utterance(5, 5));
    expect(backlog.state().behind).toBe(false);
    backlog.add(utterance(10, 1));
    expect(backlog.state().behind).toBe(true);
    backlog.take();
    expect(backlog.state().behind).toBe(false);
  });

  it('skips the oldest past 90 seconds, says which stretch, and never holds more', () => {
    const backlog = new UtteranceBacklog(rate);
    const gaps = [];
    for (let index = 0; index < 40; index++) {
      gaps.push(...backlog.add(utterance(index * 8, 8)));
      expect(backlog.state().seconds).toBeLessThanOrEqual(backlogLimits.heldSeconds);
    }
    // 320 s arrived in eights, joined by three: each time a fourth 24 s would pass 90 s, the
    // oldest 24 s goes
    expect(backlog.state()).toEqual({ waiting: 4, seconds: 80, behind: true, skippedSeconds: 240 });
    expect(gaps).toHaveLength(10);
    expect(gaps[0]).toEqual({ start: 0, end: 24 });
    expect(gaps.at(-1)).toEqual({ start: 216, end: 240 });
    // what is left is the newest, oldest first
    expect(backlog.take()!.start).toBe(gaps.length * 24);
    expect(backlogLimits.heldSeconds).toBe(90);
  });

  it('keeps the newest even when it alone is over the limit, so the stream stays live', () => {
    const backlog = new UtteranceBacklog(rate, {
      heldSeconds: 5,
      joinedSeconds: 2,
      behindSeconds: 1,
    });
    expect(backlog.add(utterance(0, 4))).toEqual([]);
    expect(backlog.add(utterance(4, 8))).toEqual([{ start: 0, end: 4 }]);
    expect(backlog.state()).toEqual({ waiting: 1, seconds: 8, behind: true, skippedSeconds: 4 });
    expect(backlog.take()).toMatchObject({ start: 4, end: 12 });
  });

  it('lets go of what waits when the session stops, and refuses a rate that is none', () => {
    const backlog = new UtteranceBacklog(rate);
    backlog.add(utterance(0, 6));
    backlog.clear();
    expect(backlog.take()).toBeUndefined();
    expect(backlog.state().seconds).toBe(0);
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      expect(() => new UtteranceBacklog(bad), String(bad)).toThrow('Unsupported sample rate.');
    }
  });
});
