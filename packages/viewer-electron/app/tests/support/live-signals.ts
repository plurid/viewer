/** Synthetic audio for the live-input tests: mono 16-bit samples at 16 kHz unless a rate is given. */
export const liveRate = 16000;
export const liveSamples = (seconds: number, at = liveRate) => Math.round(seconds * at);

/** A steady voice-like tone at `level` of full scale (its root mean square). */
export function tone(seconds: number, level = 0.2, at = liveRate): Int16Array {
  const out = new Int16Array(liveSamples(seconds, at));
  const peak = level * Math.SQRT2 * 32767;
  for (let index = 0; index < out.length; index++) {
    out[index] = Math.round(peak * Math.sin((2 * Math.PI * 220 * index) / at));
  }
  return out;
}
/** Room sound at `level`: the same small wave each time, so a run repeats. */
export function room(seconds: number, level = 0.001, at = liveRate): Int16Array {
  const out = new Int16Array(liveSamples(seconds, at));
  const peak = level * Math.SQRT2 * 32767;
  for (let index = 0; index < out.length; index++) {
    out[index] = Math.round(peak * Math.sin((2 * Math.PI * 50 * index) / at));
  }
  return out;
}
/** Speech as its level goes: syllables of 180 ms, each followed by a 40 ms dip to `dip`. */
export function speech(seconds: number, dip = 0.001, level = 0.2): Int16Array {
  const out = new Int16Array(liveSamples(seconds));
  const syllable = [...tone(0.18, level), ...tone(0.04, dip)];
  for (let index = 0; index < out.length; index++) {
    out[index] = syllable[index % syllable.length]!;
  }
  return out;
}
/** The parts one after another, as the bytes a capture sends. */
export function stream(...parts: Int16Array[]): Uint8Array<ArrayBuffer> {
  const all = new Int16Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    all.set(part, offset);
    offset += part.length;
  }
  return new Uint8Array(all.buffer);
}
