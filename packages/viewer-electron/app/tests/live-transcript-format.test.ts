/** The transcript a live session builds: its times, and the three forms it is saved in. */
import { describe, expect, it } from 'vitest';
import {
  clockTime,
  spokenText,
  transcriptLimits,
  transcriptMarkdown,
  transcriptRoom,
  transcriptSRT,
  transcriptSeconds,
  transcriptText,
  transcriptVTT,
} from '../src/domain/live-input/transcript';
import type { TranscriptEntry } from '../src/domain/live-input/transcript';

const line = (start: number, end: number, text: string, continues = false): TranscriptEntry => ({
  kind: 'line',
  start,
  end,
  text,
  continues,
});
const entries: TranscriptEntry[] = [
  line(0.4, 3.1, 'Good morning, everyone.'),
  line(5, 13, 'Today we look at how a river'),
  line(13, 16.25, 'cuts its valley.', true),
  { kind: 'gap', start: 40, end: 70.5 },
  line(3725.5, 3728, 'Any questions?'),
];

describe('a time in a transcript', () => {
  it('reads as minutes and seconds, with hours when there are any', () => {
    expect([0, 5.9, 65, 754, 3600, 3725.5, 36_000].map(clockTime)).toEqual([
      '0:00',
      '0:05',
      '1:05',
      '12:34',
      '1:00:00',
      '1:02:05',
      '10:00:00',
    ]);
    expect(clockTime(-3)).toBe('0:00');
  });
});

describe('what the recognizer heard', () => {
  it('is its words on one line, and nothing for audio it found blank', () => {
    expect(spokenText('  Hello,\n  world. ')).toBe('Hello, world.');
    expect(spokenText('')).toBe('');
    expect(spokenText(' [BLANK_AUDIO] ')).toBe('');
    expect(spokenText('[BLANK_AUDIO] [BLANK_AUDIO]')).toBe('');
    // a remark the recognizer makes is kept: only its own marker for nothing is dropped
    expect(spokenText('[BLANK_AUDIO] yes')).toBe('[BLANK_AUDIO] yes');
    expect(spokenText('(laughter)')).toBe('(laughter)');
  });
});

describe('a transcript', () => {
  it('covers the audio up to the end of its last entry', () => {
    expect(transcriptSeconds(entries)).toBe(3728);
    expect(transcriptSeconds([])).toBe(0);
  });

  it('as text joins a sentence that was cut at the length limit', () => {
    expect(transcriptText(entries)).toBe(
      [
        'Good morning, everyone.',
        'Today we look at how a river cuts its valley.',
        'Any questions?',
      ].join('\n'),
    );
    expect(transcriptText([line(0, 1, 'tail of nothing', true)])).toBe('tail of nothing');
    expect(transcriptText([line(0, 1, '')])).toBe('');
  });

  it('as Markdown has a title, a start and a timed paragraph for each stretch', () => {
    expect(
      transcriptMarkdown(entries, { title: 'Live transcript', started: '2026-12-20 12:54' }),
    ).toBe(
      [
        '# Live transcript',
        'Started 2026-12-20 12:54.',
        '**0:00** Good morning, everyone.',
        '**0:05** Today we look at how a river cuts its valley.',
        '_0:40 to 1:10 was not transcribed: recognition was behind live audio._',
        '**1:02:05** Any questions?',
      ].join('\n\n') + '\n',
    );
    expect(transcriptMarkdown([], { title: 'Empty' })).toBe('# Empty\n');
  });

  it('as Markdown keeps what was said as text, whatever it looks like', () => {
    const said = transcriptMarkdown(
      [line(0, 1, '# not a heading, *not* emphasis, <b>no tag</b>')],
      {
        title: 'Notes [draft]',
      },
    );
    expect(said).toBe(
      '# Notes \\[draft\\]\n\n**0:00** \\# not a heading, \\*not\\* emphasis, \\<b\\>no tag\\</b\\>\n',
    );
  });

  it('as SubRip numbers a cue for each utterance and leaves gaps out', () => {
    expect(transcriptSRT(entries)).toBe(
      [
        '1\n00:00:00,400 --> 00:00:03,100\nGood morning, everyone.\n',
        '2\n00:00:05,000 --> 00:00:13,000\nToday we look at how a river\n',
        '3\n00:00:13,000 --> 00:00:16,250\ncuts its valley.\n',
        '4\n01:02:05,500 --> 01:02:08,000\nAny questions?\n',
      ].join('\n'),
    );
    expect(transcriptSRT([])).toBe('');
  });

  it('as WebVTT starts with its header and uses a point in times', () => {
    expect(transcriptVTT(entries.slice(0, 1))).toBe(
      'WEBVTT\n\n00:00:00.400 --> 00:00:03.100\nGood morning, everyone.\n',
    );
    expect(transcriptVTT([])).toBe('WEBVTT\n');
  });

  it('keeps a cue whole: no empty line, no arrow, and an end after its start', () => {
    const odd = [line(2, 2, 'first\n\nsecond --> third')];
    expect(transcriptSRT(odd)).toBe('1\n00:00:02,000 --> 00:00:02,001\nfirst second --> third\n');
    expect(transcriptVTT(odd)).toBe(
      'WEBVTT\n\n00:00:02.000 --> 00:00:02.001\nfirst second -> third\n',
    );
  });

  it('has room until one of its limits is reached', () => {
    expect(transcriptRoom(0, 10, line(0, 1, 'four'))).toEqual({ fits: true, characters: 14 });
    expect(transcriptRoom(0, transcriptLimits.characters - 3, line(0, 1, 'four')).fits).toBe(false);
    expect(transcriptRoom(transcriptLimits.entries - 1, 0, line(0, 1, 'a')).fits).toBe(true);
    expect(transcriptRoom(transcriptLimits.entries, 0, line(0, 1, 'a')).fits).toBe(false);
    expect(transcriptRoom(0, 0, line(0, transcriptLimits.seconds, 'a')).fits).toBe(true);
    expect(transcriptRoom(0, 0, line(0, transcriptLimits.seconds + 1, 'a')).fits).toBe(false);
    expect(transcriptRoom(0, 0, { kind: 'gap', start: 0, end: 5 })).toEqual({
      fits: true,
      characters: 0,
    });
  });
});
