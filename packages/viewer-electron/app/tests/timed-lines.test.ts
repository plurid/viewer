/** The lines of a subtitle or lyric file: opened, changed all at once, and written to read back. */
import { describe, expect, it } from 'vitest';
import { editableSubtitles } from '@/domain/previews/data/subtitle-edits';
import { parseSubtitles, writeSubtitles } from '@/domain/previews/data/subtitles';
import {
  nameSpeakers,
  replaceInLines,
  shiftLines,
  speakersOnce,
  startLineAt,
} from '@/domain/previews/data/timed-lines';
import type { TimedLine } from '@/domain/previews/data/timed-lines';

const line = (start: number, end: number, text: string, speaker?: string): TimedLine => ({
  start,
  end,
  text,
  ...(speaker ? { speaker } : {}),
});
const times = (lines: readonly TimedLine[]) => lines.map(({ start, end }) => [start, end]);

describe('a lyric file', () => {
  const song = [
    '\uFEFF[ar:Ștefan & 春]',
    '[ti:Pe drum]',
    '[offset:+500]',
    '[length:01:10]',
    '[00:10.50][00:40.50]Refren: mergem înainte',
    '[00:14.00]',
    '[00:20.25]<00:20.25>春が <00:21.00>来た',
    '',
  ].join('\n');

  it('opens with a line for each repeated time, and its offset already counted', () => {
    const { lines, tags, plainer } = editableSubtitles(song, 'lrc');
    expect(lines).toEqual([
      line(10_000, 13_500, 'Refren: mergem înainte'),
      line(19_750, 40_000, '春が 来た'),
      line(40_000, 70_000, 'Refren: mergem înainte'),
    ]);
    // the offset and the length are not written twice
    expect(tags).toEqual(['[ar:Ștefan & 春]', '[ti:Pe drum]']);
    // it times words, which the editor does not
    expect(plainer).toBe(true);
  });

  it('is written with the gaps between lines, and reads back the same', () => {
    const { lines, tags } = editableSubtitles(song, 'lrc');
    const written = writeSubtitles(lines, 'lrc', tags);
    expect(written).toBe(
      [
        '[ar:Ștefan & 春]',
        '[ti:Pe drum]',
        '[00:10.00]Refren: mergem înainte',
        '[00:13.50]',
        '[00:19.75]春が 来た',
        '[00:40.00]Refren: mergem înainte',
        '[01:10.00]',
        '',
      ].join('\n'),
    );
    expect(editableSubtitles(written, 'lrc')).toEqual({ lines, tags, plainer: false });
  });

  it('rounds to hundredths, never to a sixtieth second, past an hour too', () => {
    const written = writeSubtitles(
      [line(59_996, 61_000, 'a'), line(3_723_450, 3_724_000, 'b')],
      'lrc',
    );
    expect(written.split('\n')).toEqual([
      '[01:00.00]a',
      '[01:01.00]',
      '[62:03.45]b',
      '[62:04.00]',
      '',
    ]);
  });
});

describe('speakers', () => {
  const talk = [
    line(0, 1000, 'Hello.', 'Ana'),
    line(1000, 2000, 'Welcome.'),
    line(2000, 3000, 'Thanks.', 'Bo & Co'),
  ];

  it('are on every line of WebVTT, and where they change in SRT', () => {
    const vtt = writeSubtitles(talk, 'vtt');
    expect(vtt).toContain('<v Ana>Welcome.');
    expect(vtt).toContain('<v Bo &amp; Co>Thanks.');
    expect(parseSubtitles(vtt, 'vtt').cues.map((cue) => [cue.speaker, cue.text])).toEqual([
      ['Ana', 'Hello.'],
      ['Ana', 'Welcome.'],
      ['Bo & Co', 'Thanks.'],
    ]);
    expect(editableSubtitles(vtt, 'vtt')).toEqual({ lines: talk, tags: [], plainer: false });
    expect(parseSubtitles(writeSubtitles(talk, 'srt'), 'srt').cues.map((cue) => cue.text)).toEqual([
      'Ana: Hello.',
      'Welcome.',
      'Bo & Co: Thanks.',
    ]);
  });

  it('keep their own words when a line goes away', () => {
    const without = speakersOnce(nameSpeakers(talk).slice(1));
    expect(without).toEqual([line(1000, 2000, 'Welcome.', 'Ana'), talk[2]]);
  });
});

it('says when a file has styling an edited copy would lose', () => {
  const srt = (text: string) => `1\n00:00:01,000 --> 00:00:02,000\n${text}\n`;
  expect(editableSubtitles(srt('3 < 4 and 5 > 2'), 'srt').plainer).toBe(false);
  expect(editableSubtitles(srt('<i>Softly</i>'), 'srt').plainer).toBe(true);
  expect(editableSubtitles(srt('{\\an8}Above'), 'srt').plainer).toBe(true);
  const placed = 'WEBVTT\n\n00:01.000 --> 00:02.000 line:0\nAbove\n';
  expect(editableSubtitles(placed, 'vtt').plainer).toBe(true);
});

describe('every line at once', () => {
  const lines = [line(500, 1500, 'Cat, concat, CAT!'), line(1500, 2500, 'pisică și pisicăre')];

  it('moves by the same time, none before the start', () => {
    expect(times(shiftLines(lines, 250))).toEqual([
      [750, 1750],
      [1750, 2750],
    ]);
    expect(times(shiftLines(lines, -2000))).toEqual([
      [0, 1],
      [0, 500],
    ]);
  });

  it('replaces whole words in any script, or any letters when asked', () => {
    const replaced = replaceInLines(lines, 'cat', '$& dog', { wholeWords: true });
    expect(replaced.count).toBe(2);
    // the replacement is taken as it is typed
    expect(replaced.lines[0]!.text).toBe('$& dog, concat, $& dog!');
    // a line without the word is the same line
    expect(replaced.lines[1]).toBe(lines[1]);
    expect(replaceInLines(lines, 'pisică', 'câine', { wholeWords: true }).lines[1]!.text).toBe(
      'câine și pisicăre',
    );
    expect(replaceInLines(lines, 'cat', 'x', { wholeWords: false }).count).toBe(3);
    expect(replaceInLines(lines, 'cat,', 'x', { wholeWords: true }).count).toBe(1);
    expect(replaceInLines(lines, '  ', 'x', { wholeWords: false }).count).toBe(0);
  });
});

describe('a line’s start', () => {
  const lines = [line(0, 1000, 'a'), line(1000, 2000, 'b'), line(4000, 5000, 'c')];

  it('takes the end of the line before with it when they touch or would overlap', () => {
    expect(times(startLineAt(lines, 1, 1500))).toEqual([
      [0, 1500],
      [1500, 2000],
      [4000, 5000],
    ]);
    expect(times(startLineAt(lines, 1, 600))).toEqual([
      [0, 600],
      [600, 2000],
      [4000, 5000],
    ]);
    // a silence between two lines stays one
    expect(times(startLineAt(lines, 2, 3000))[1]).toEqual([1000, 2000]);
  });

  it('keeps a line’s length when it starts after its own end, and the lines in order', () => {
    expect(startLineAt(lines, 1, 6000)).toEqual([
      line(0, 4000, 'a'),
      line(4000, 5000, 'c'),
      line(6000, 7000, 'b'),
    ]);
  });
});
