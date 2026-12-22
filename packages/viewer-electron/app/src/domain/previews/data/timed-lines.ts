/**
 * Timed lines a person corrects: subtitles made from a recording, or a subtitle or lyric file
 * opened to edit. Times are milliseconds. Nothing here changes the lines it is given.
 */
export interface TimedLine {
  start: number;
  end: number;
  text: string;
  /** Who speaks from this line on, until a line names someone else. */
  speaker?: string;
}

/** Who speaks each line: the last name given, up to it. */
export function speakersOf(lines: readonly TimedLine[]): (string | undefined)[] {
  let speaker: string | undefined;
  return lines.map((line) => (speaker = line.speaker?.trim() || speaker));
}

/** Every line with its speaker written on it, so lines can be moved, joined or removed. */
export function nameSpeakers<Line extends TimedLine>(lines: readonly Line[]): Line[] {
  const speakers = speakersOf(lines);
  return lines.map((line, index) => ({ ...line, speaker: speakers[index] }));
}

/** The lines with a speaker only where the name changes. */
export function speakersOnce<Line extends TimedLine>(lines: readonly Line[]): Line[] {
  const speakers = speakersOf(lines);
  return lines.map((line, index) => {
    const { speaker: _speaker, ...rest } = line;
    const speaker = speakers[index];
    return (speaker && speaker !== speakers[index - 1] ? { ...rest, speaker } : rest) as Line;
  });
}

/** Moves every line by the same time. None starts before the recording does. */
export function shiftLines<Line extends TimedLine>(lines: readonly Line[], by: number): Line[] {
  return lines.map((line) => {
    const start = Math.max(0, line.start + by);
    return { ...line, start, end: Math.max(start + 1, line.end + by) };
  });
}

/**
 * Starts one line at another time. Its end stays where it was, unless the line now starts after
 * it: then the line keeps its length. The line before it ends no later than this one starts, and
 * goes on up to it if it did before.
 */
export function startLineAt<Line extends TimedLine>(
  lines: readonly Line[],
  index: number,
  time: number,
): Line[] {
  const line = lines[index];
  if (!line) return [...lines];
  const start = Math.max(0, Math.round(time));
  const end = line.end > start ? line.end : start + Math.max(1, line.end - line.start);
  const before = lines[index - 1];
  const next = lines.with(index, { ...line, start, end });
  if (before && before.start < start && (before.end > start || before.end === line.start))
    // no further than the line after, when this one is moved past it
    next[index - 1] = { ...before, end: Math.min(start, lines[index + 1]?.start ?? start) };
  return next.sort((a, b) => a.start - b.start);
}

export interface Replaced<Line> {
  lines: Line[];
  /** How many places changed. */
  count: number;
}

/** Replaces a word or a phrase in every line. Capital letters are told apart only when asked. */
export function replaceInLines<Line extends TimedLine>(
  lines: readonly Line[],
  find: string,
  replacement: string,
  options: { wholeWords: boolean; matchCase?: boolean },
): Replaced<Line> {
  const words = find.trim();
  if (!words) return { lines: [...lines], count: 0 };
  const literal = words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  // letters of any script: \b knows only English ones
  const letter = '[\\p{L}\\p{M}\\p{N}_]';
  const pattern = new RegExp(
    options.wholeWords ? `(?<!${letter})${literal}(?!${letter})` : literal,
    options.matchCase ? 'gu' : 'giu',
  );
  let count = 0;
  const changed = lines.map((line) => {
    const text = line.text.replace(pattern, () => {
      count++;
      return replacement.trim();
    });
    return text === line.text ? line : { ...line, text };
  });
  return { lines: changed, count };
}
