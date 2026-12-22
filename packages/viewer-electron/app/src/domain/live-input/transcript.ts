import { tr } from '@/domain/language/text';
/**
 * What a live session heard, as it is shown and saved (docs/research/media-inputs.md). Times are
 * seconds of audio from the start of the transcript.
 */

/** One recognized utterance. */
export interface TranscriptLine {
  kind: 'line';
  start: number;
  end: number;
  text: string;
  /** The language the recognizer heard, when it says. */
  language?: string;
  /** The utterance before it was cut at the length limit: this may continue its sentence. */
  continues: boolean;
}

/** A stretch that was not recognized: recognition was too far behind live audio. */
export interface TranscriptGap {
  kind: 'gap';
  start: number;
  end: number;
}

export type TranscriptEntry = TranscriptLine | TranscriptGap;

export interface TranscriptLimits {
  entries: number;
  characters: number;
  seconds: number;
}
/** How much one transcript holds. A session that reaches a limit stops and says so. */
export const transcriptLimits: Readonly<TranscriptLimits> = {
  entries: 20_000,
  characters: 2_000_000,
  /** Six hours of audio. */
  seconds: 6 * 60 * 60,
};

/** What the recognizer writes for audio it found nothing in. */
const blank = /^\s*(\[BLANK_AUDIO\]\s*)*$/;

/** The words of an utterance, or nothing when the recognizer heard none. */
export function spokenText(text: string): string {
  return blank.test(text) ? '' : text.replace(/\s+/g, ' ').trim();
}

const two = (value: number) => String(value).padStart(2, '0');

/** A time as a person reads it: `0:05`, `12:34`, `1:02:03`. */
export function clockTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = whole % 60;
  return hours ? `${hours}:${two(minutes)}:${two(rest)}` : `${minutes}:${two(rest)}`;
}

/** A cue time: `00:01:02,345` in SubRip, `00:01:02.345` in WebVTT. */
function cueTime(seconds: number, separator: ',' | '.'): string {
  const milliseconds = Math.max(0, Math.round(seconds * 1000));
  const hours = Math.floor(milliseconds / 3_600_000);
  const minutes = Math.floor((milliseconds % 3_600_000) / 60_000);
  const rest = Math.floor((milliseconds % 60_000) / 1000);
  const fraction = String(milliseconds % 1000).padStart(3, '0');
  return `${two(hours)}:${two(minutes)}:${two(rest)}${separator}${fraction}`;
}

const lines = (entries: readonly TranscriptEntry[]) =>
  entries.filter((entry): entry is TranscriptLine => entry.kind === 'line' && !!entry.text);

/** How much audio a transcript covers: the end of its last entry. */
export function transcriptSeconds(entries: readonly TranscriptEntry[]): number {
  return entries.reduce((latest, entry) => Math.max(latest, entry.end), 0);
}

/** The text alone, one paragraph a line: a sentence cut at the length limit is joined again. */
export function transcriptText(entries: readonly TranscriptEntry[]): string {
  const paragraphs: string[] = [];
  for (const entry of entries) {
    if (entry.kind !== 'line' || !entry.text) continue;
    if (entry.continues && paragraphs.length) {
      paragraphs[paragraphs.length - 1] += ' ' + entry.text;
    } else paragraphs.push(entry.text);
  }
  return paragraphs.join('\n');
}

const gapNote = (gap: TranscriptGap) =>
  tr('{clockTime} to {clockTime2} was not transcribed: recognition was behind live audio.', {
    clockTime: clockTime(gap.start),
    clockTime2: clockTime(gap.end),
  });

/** In Markdown these characters would start a list, a heading or emphasis at a line's start. */
const escaped = (text: string) => text.replace(/([\\`*_[\]<>#])/g, '\\$1');

/**
 * The transcript as a Markdown document: a title, when it began, and a paragraph for each stretch
 * of speech with the time it started at.
 */
export function transcriptMarkdown(
  entries: readonly TranscriptEntry[],
  about: { title: string; started?: string },
): string {
  const parts = [`# ${escaped(about.title)}`];
  if (about.started) parts.push(tr('Started {started}.', { started: about.started }));
  let paragraph: { start: number; text: string } | undefined;
  const close = () => {
    if (paragraph) parts.push(`**${clockTime(paragraph.start)}** ${escaped(paragraph.text)}`);
    paragraph = undefined;
  };
  for (const entry of entries) {
    if (entry.kind === 'gap') {
      close();
      parts.push(`_${gapNote(entry)}_`);
    } else if (entry.text) {
      if (entry.continues && paragraph) paragraph.text += ' ' + entry.text;
      else {
        close();
        paragraph = { start: entry.start, text: entry.text };
      }
    }
  }
  close();
  return parts.join('\n\n') + '\n';
}

/** A cue ends after it starts, also when the recognizer's times are equal. */
const cueEnd = (line: TranscriptLine) => Math.max(line.end, line.start + 0.001);
/** A cue's text is one block: an empty line would end it early. */
const cueText = (text: string) => text.replace(/\s*\n\s*/g, ' ');

/** SubRip subtitles: one numbered cue for each utterance. */
export function transcriptSRT(entries: readonly TranscriptEntry[]): string {
  return lines(entries)
    .map(
      (line, index) =>
        `${index + 1}\n${cueTime(line.start, ',')} --> ${cueTime(cueEnd(line), ',')}\n${cueText(line.text)}\n`,
    )
    .join('\n');
}

/** WebVTT subtitles. `-->` in a cue's text would be read as a time line. */
export function transcriptVTT(entries: readonly TranscriptEntry[]): string {
  const cues = lines(entries).map(
    (line) =>
      `${cueTime(line.start, '.')} --> ${cueTime(cueEnd(line), '.')}\n${cueText(line.text).replace(/-->/g, '->')}\n`,
  );
  return ['WEBVTT\n', ...cues].join('\n');
}

export const transcriptFormats = [
  { id: 'markdown', label: tr('Markdown'), extension: 'md' },
  { id: 'srt', label: tr('SubRip subtitles'), extension: 'srt' },
  { id: 'vtt', label: tr('WebVTT subtitles'), extension: 'vtt' },
] as const;
export type TranscriptFormat = (typeof transcriptFormats)[number]['id'];

/**
 * Whether another entry fits a transcript of so many entries and characters, and its count of
 * characters with it.
 */
export function transcriptRoom(
  entries: number,
  characters: number,
  next: TranscriptEntry,
  limits: TranscriptLimits = transcriptLimits,
): { fits: boolean; characters: number } {
  const total = characters + (next.kind === 'line' ? next.text.length : 0);
  return {
    fits: entries < limits.entries && total <= limits.characters && next.end <= limits.seconds,
    characters: total,
  };
}
