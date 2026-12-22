/** Opens a subtitle or lyric file's lines to edit. */
import { lyricTags } from './lyrics';
import { parseSubtitles } from './subtitles';
import type { SubtitleFormat } from './subtitles';
import { speakersOnce } from './timed-lines';
import type { TimedLine } from './timed-lines';

/** The formats a file can be edited in: Viewer writes each of them. */
export const editableFormats = ['srt', 'vtt', 'lrc'] as const;
export type EditableFormat = (typeof editableFormats)[number];
export const editableFormat = (format: SubtitleFormat): format is EditableFormat =>
  (editableFormats as readonly string[]).includes(format);

export interface EditableSubtitles {
  lines: TimedLine[];
  /** A lyric file's title, artist and other tags, as written, to save again. */
  tags: string[];
  /** The file has styling, positions or word times, which an edited copy does not keep. */
  plainer: boolean;
}

const styled: Record<EditableFormat, RegExp> = {
  srt: /<\/?[a-z][^>]*>|\{\\[^}]*\}/i,
  vtt: /<(?!\/?v[\s.>])[^>]+>|^(?:STYLE|REGION)\b/m,
  lrc: /<\d{1,5}:[0-5]?\d(?:[.:]\d{1,3})?>/,
};

/** The lines of a subtitle or lyric file, to edit. */
export function editableSubtitles(text: string, format: EditableFormat): EditableSubtitles {
  const { cues } = parseSubtitles(text, format);
  const lines = cues
    .filter((cue) => cue.text)
    .toSorted((a, b) => a.start - b.start)
    .map(({ start, end, text: words, speaker }): TimedLine => ({
      start,
      end,
      text: words,
      ...(speaker ? { speaker } : {}),
    }));
  return {
    lines: speakersOnce(lines),
    tags: format === 'lrc' ? lyricTags(text) : [],
    plainer: styled[format].test(text) || cues.some((cue) => !!cue.settings),
  };
}
