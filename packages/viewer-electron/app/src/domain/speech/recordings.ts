/**
 * Subtitles made from a recording: what the recognizer heard, cut into lines a person can read
 * while they play. Times are milliseconds from the start of the recording.
 */

export interface RecordingLine {
  start: number;
  end: number;
  text: string;
}

/** A phrase as the recognizer timed it, in milliseconds from the start of its stretch. */
export interface RecognizedPhrase {
  start: number;
  end: number;
  text: string;
}

export const recordingLimits = {
  /** Six hours, as a live transcript. */
  seconds: 6 * 60 * 60,
  lines: 20_000,
  /** Two rows of 42 characters: what subtitles show at once. */
  characters: 84,
} as const;

/** What a transcription tells the window that asked for it. */
export type SpeechRecordingEvent =
  | { id: string; kind: 'heard'; seconds: number; lines: RecordingLine[] }
  /** It is over: the recording was read to its end, or a reason says why not. */
  | { id: string; kind: 'ended'; reason?: string };

/** What a window learns when a transcription begins. */
export interface SpeechRecordingStart {
  id: string;
  /** Length of the recording, in seconds. */
  duration: number;
  language: string;
  /** The installed model that recognizes it. */
  model: string;
}

/** What the recognizer writes where nobody speaks. */
const blank = /^\s*(?:\[BLANK_AUDIO\]\s*)*$/;

/** Where a text may be cut, best places first: after a sentence, a clause, a word. */
const cuts = [/[.!?…]["”’»)]*\s+|[。！？]["”’»)]*\s*/gu, /[,;:]\s+|[、，；：]\s*/gu, /\s+/gu];

/** The best place to cut, closest to the middle that leaves neither side too short. */
function cutAt(text: string): number {
  const middle = text.length / 2;
  const least = text.length / 4;
  for (const pattern of cuts) {
    let best: number | undefined;
    for (const match of text.matchAll(pattern)) {
      const at = match.index + match[0].length;
      if (at < least || at > text.length - least) continue;
      if (best === undefined || Math.abs(at - middle) < Math.abs(best - middle)) best = at;
    }
    if (best !== undefined) return best;
  }
  // one long word, or a script without spaces: never between the halves of one character
  const at = Math.floor(middle);
  return /[\uDC00-\uDFFF]/.test(text[at] ?? '') ? at + 1 : at;
}

/** Cuts one line in two at a place in its text, its time shared by the length of each side. */
export function splitLine(line: RecordingLine, at: number): [RecordingLine, RecordingLine] {
  const share = line.text.length ? at / line.text.length : 0.5;
  const time = Math.round(line.start + (line.end - line.start) * share);
  return [
    { start: line.start, end: time, text: line.text.slice(0, at).trim() },
    { start: time, end: line.end, text: line.text.slice(at).trim() },
  ];
}

export function joinLines(first: RecordingLine, second: RecordingLine): RecordingLine {
  return {
    start: first.start,
    end: Math.max(first.end, second.end),
    text: [first.text, second.text].filter(Boolean).join(' '),
  };
}

function readable(line: RecordingLine): RecordingLine[] {
  if (line.text.length <= recordingLimits.characters) return [line];
  const [first, second] = splitLine(line, cutAt(line.text));
  return [...readable(first), ...readable(second)];
}

/** Lines for one stretch of the recording: `start` to `end` is where the stretch lies in it. */
export function recordingLines(
  phrases: readonly RecognizedPhrase[],
  start: number,
  end: number,
): RecordingLine[] {
  const lines: RecordingLine[] = [];
  let from = start;
  for (const phrase of phrases) {
    if (blank.test(phrase.text)) continue;
    // the recognizer reads stretches of 30 seconds: its times can pass the end of a shorter one
    const first = Math.min(end, Math.max(from, start + phrase.start));
    const last = Math.min(end, Math.max(first, start + phrase.end));
    const text = phrase.text.replace(/\s+/g, ' ').trim();
    if (last <= first) {
      // no time of its own: said together with the line before it
      const before = lines.pop();
      if (before) lines.push(...readable({ ...before, text: `${before.text} ${text}` }));
      else lines.push(...readable({ start: first, end: first + 1, text }));
    } else lines.push(...readable({ start: first, end: last, text }));
    from = lines.at(-1)!.end;
  }
  return lines;
}
