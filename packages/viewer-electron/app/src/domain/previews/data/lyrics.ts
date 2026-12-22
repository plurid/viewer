interface LyricLine {
  start: number;
  markup: string;
}

const timeTag = /\[(\d{1,5}):([0-5]?\d)(?:[.:](\d{1,3}))?\][ \t]*/y;
const time = (minutes: string, seconds: string, fraction = '') =>
  (Number(minutes) * 60 + Number(seconds)) * 1000 + Number(fraction.padEnd(3, '0'));

/** A line's own tag, such as `[ar:Artist]`. */
const metadataTag = /^\[([a-z]+)\s*:\s*([^\]]*)\]$/i;

/**
 * The tags to write again with changed lines. The offset is already in the times that were read,
 * and the length may no longer be true.
 */
export function lyricTags(text: string): string[] {
  return text
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\n|\r/)
    .map((line) => line.trim())
    .filter((line) => {
      const field = metadataTag.exec(line)?.[1]?.toLowerCase();
      return !!field && field !== 'offset' && field !== 'length';
    });
}

export interface WrittenLyric {
  start: number;
  end: number;
  text: string;
}

/** `[01:02.34]`: minutes, seconds and hundredths, as players read it. */
function lyricTime(milliseconds: number): string {
  const hundredths = Math.max(0, Math.round(milliseconds / 10));
  const two = (value: number) => String(value).padStart(2, '0');
  const seconds = Math.floor(hundredths / 100);
  return `[${two(Math.floor(seconds / 60))}:${two(seconds % 60)}.${two(hundredths % 100)}]`;
}

/**
 * A lyric file. The format has no end of a line: an empty timed line stands where one ends before
 * the next begins.
 */
export function writeLyrics(lines: readonly WrittenLyric[], tags: readonly string[] = []): string {
  const written = [...tags];
  for (const [index, line] of lines.entries()) {
    written.push(lyricTime(line.start) + line.text.split(/\s*\n\s*/).join(' '));
    const next = lines[index + 1];
    if (!next || next.start - line.end >= 10) written.push(lyricTime(line.end));
  }
  return written.join('\n') + '\n';
}

/** A repeated timestamp shares the line that follows. Empty timed lines end the previous line. */
export function lyricCues(lines: string[], limit: number) {
  let title: string | undefined;
  let length = 0;
  let offset = 0;
  let skipped = 0;
  let truncated = false;
  const items: LyricLine[] = [];
  let remaining = 4_000_000;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const metadata = metadataTag.exec(line);
    if (metadata) {
      const field = metadata[1]!.toLowerCase();
      const value = metadata[2]!.trim();
      if (field === 'ti') title = value;
      if (field === 'offset' && /^[+-]?\d{1,8}$/.test(value)) offset = Number(value);
      if (field === 'length') {
        const duration = /^(\d{1,5}):([0-5]?\d)(?:[.:](\d{1,3}))?$/.exec(value);
        if (duration) length = time(duration[1]!, duration[2]!, duration[3]);
      }
      continue;
    }
    const starts: number[] = [];
    let cursor = 0;
    while (cursor < line.length) {
      timeTag.lastIndex = cursor;
      const match = timeTag.exec(line);
      if (!match) break;
      cursor = timeTag.lastIndex;
      if (starts.length + items.length === limit) {
        truncated = true;
        break;
      }
      starts.push(time(match[1]!, match[2]!, match[3]));
    }
    if (!starts.length && !truncated) skipped++;
    if (truncated && line[cursor] === '[') {
      // Continue through the remaining time tags without storing them.
      timeTag.lastIndex = cursor;
      while (timeTag.exec(line)) cursor = timeTag.lastIndex;
    }
    const markup = line
      .slice(cursor)
      .replace(/<\d{1,5}:[0-5]?\d(?:[.:]\d{1,3})?>/g, '')
      .trim();
    for (const start of starts) {
      if ((remaining -= markup.length) < 0) {
        truncated = true;
        break;
      }
      items.push({ start, markup });
    }
    if (truncated) break;
  }
  for (const item of items) item.start = Math.max(0, item.start - offset);
  items.sort((a, b) => a.start - b.start);
  const cues = [];
  let next = 0;
  for (const item of items) {
    if (!item.markup) continue;
    while (next < items.length && items[next]!.start <= item.start) next++;
    const end = items[next]?.start ?? (length > item.start ? length : item.start + 5000);
    cues.push({ ...item, end });
  }
  return { title, cues, skipped, truncated };
}
