import { describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { readScore } from '../src/domain/previews/music/score';
import { musicSamples } from '../tools/playground/samples/music';
import { byteSource } from './support/byte-source';

const end = [0, 0xff, 0x2f, 0];
const tempo = [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20];
const label = (name: string) => [0, 0xff, 3, name.length, ...strToU8(name)];

function midi(tracks: number[][], division = 96, format = tracks.length === 1 ? 0 : 1) {
  return byteSource(
    Uint8Array.from([
      ...strToU8('MThd'),
      0,
      0,
      0,
      6,
      0,
      format,
      0,
      tracks.length,
      division >> 8,
      division & 255,
      ...tracks.flatMap((track) => [...strToU8('MTrk'), 0, 0, 0, track.length, ...track]),
    ]),
  );
}

describe('standard MIDI files', () => {
  it('uses the conductor tempo across tracks and respects chords, velocity zero and running status', async () => {
    const score = await readScore(
      midi([
        [...label('Crossing'), ...tempo, 96, 0xff, 0x51, 3, 0x0f, 0x42, 0x40, ...end],
        [...label('Piano'), 0, 0x90, 60, 80, 0, 64, 87, 96, 60, 0, 96, 64, 0, ...end],
        [...label('Viola'), 0x81, 0x40, 0x91, 67, 93, 48, 0x81, 67, 0, ...end],
      ]),
      'mid',
    );
    expect(score.title).toBe('Crossing');
    expect(score.tracks).toEqual(['Piano', 'Viola']);
    expect(score.notes).toMatchObject([
      { track: 0, pitch: 60, velocity: 80, start: 0, end: 0.5 },
      { track: 0, pitch: 64, velocity: 87, start: 0, end: 1.5 },
      { track: 1, pitch: 67, velocity: 93, start: 1.5, end: 2 },
    ]);
    expect(score.duration).toBe(2);
    expect(score.tempos.map((change) => change.bpm)).toEqual([120, 60]);
  });

  it('keeps duplicate pitches separate and holds notes while the sustain pedal is down', async () => {
    const score = await readScore(
      midi([
        [
          0,
          0x90,
          60,
          60,
          24,
          60,
          100,
          24,
          60,
          0,
          0,
          0xb0,
          64,
          127,
          24,
          0x80,
          60,
          0,
          24,
          0xb0,
          64,
          0,
          ...end,
        ],
      ]),
      'midi',
    );
    expect(score.notes).toMatchObject([
      { start: 0, end: 0.25, velocity: 60 },
      { start: 0.125, end: 0.5, velocity: 100 },
    ]);
  });

  it('uses frame timing when the file specifies SMPTE ticks', async () => {
    const score = await readScore(
      midi([[0, 0x90, 48, 64, 0x81, 0x48, 48, 0, ...end]], 0xe708),
      'mid',
    );
    expect(score.notes[0]?.end).toBe(1);
  });

  it('refuses stray data, overlong delta times, partial events and independent sequences', async () => {
    for (const track of [
      [0, 64, 0],
      [0xfe, 0xff, 0xff, 0xff, 0x0f],
      [0, 0x92, 0x10],
      [0, 0x90, 60, 70, ...tempo, 0, 60, 0],
    ]) {
      await expect(readScore(midi([track]), 'mid')).rejects.toThrow();
    }
    await expect(readScore(midi([[...end]], 96, 2), 'mid')).rejects.toThrow(/independent/);
    const read = vi.fn();
    await expect(readScore({ size: 2 ** 32, read }, 'mid')).rejects.toThrow(/limit/);
    expect(read).not.toHaveBeenCalled();
  });
});

const xml = (body: string) => byteSource(strToU8(body));
const note = (step: string, duration: number, extra = '') =>
  '<note>' +
  extra +
  '<pitch><step>' +
  step +
  '</step><octave>4</octave></pitch><duration>' +
  duration +
  '</duration></note>';
const scoreXML = `<?xml version="1.0"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise>
  <work><work-title>Rain &amp; Wind</work-title></work>
  <part-list><score-part id="P1"><part-name>Clarinet</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>2</divisions><transpose><chromatic>-2</chromatic></transpose></attributes>
      <direction><sound tempo="60"/></direction>
      ${note('D', 2)}
      ${note('F', 1, '<chord/>')}
      <note><rest/><duration>2</duration></note>
      <backup><duration>4</duration></backup>
      <forward><duration>2</duration></forward>
      ${note('E', 2, '<voice>2</voice><tie type="start"/>')}
    </measure>
    <measure number="2">
      <direction><sound tempo="120"/></direction>
      ${note('E', 2, '<voice>2</voice><tie type="stop"/>')}
    </measure>
  </part>
</score-partwise>`;

describe('MusicXML', () => {
  it('aligns chords, voices, ties and rests and uses concert pitch', async () => {
    const score = await readScore(xml(scoreXML), 'musicxml');
    expect(score.title).toBe('Rain & Wind');
    expect(score.tracks).toEqual(['Clarinet']);
    expect(score.notes).toMatchObject([
      { start: 0, end: 1, pitch: 60 },
      { start: 0, end: 0.5, pitch: 63 },
      { start: 1, end: 2.5, pitch: 62 },
    ]);
    expect(score.tempos).toEqual([
      { start: 0, bpm: 60 },
      { start: 2, bpm: 120 },
    ]);
  });

  it('opens only the score declared in the MXL container', async () => {
    function compressed(file: string) {
      return byteSource(
        zipSync({
          'META-INF/container.xml': strToU8(
            '<container><rootfiles><rootfile full-path="' + file + '"/></rootfiles></container>',
          ),
          'Other.xml': strToU8('<other/>'),
          'Music/Score.xml': strToU8(scoreXML),
        }),
      );
    }
    expect((await readScore(compressed('Music/Score.xml'), 'mxl')).duration).toBe(2.5);
    for (const invalid of ['../Score.xml', 'https://other.invalid/', 'Other.xml', 'Missing.xml']) {
      await expect(readScore(compressed(invalid), 'mxl')).rejects.toThrow();
    }
  });

  it('reads a timewise score with metronome markings and a pickup', async () => {
    const input = xml(`<score-timewise>
      <measure><part id="A">
        <attributes><divisions>4</divisions></attributes>
        <direction><direction-type><metronome>
          <beat-unit>eighth</beat-unit><beat-unit-dot/><per-minute>80</per-minute>
        </metronome></direction-type></direction>
        ${note('A', 2)}
      </part></measure>
      <measure><part id="A">${note('B', 4)}</part></measure>
    </score-timewise>`);
    const score = await readScore(input, 'musicxml');
    expect(score.duration).toBeCloseTo(1.5);
    expect(score.notes[1]?.start).toBe(0.5);
  });

  it('rejects external entities, invalid timing and excessive decoded scores', async () => {
    for (const body of [
      scoreXML.replace('dtd">', 'dtd" [<!ENTITY x SYSTEM "file:///test">]>'),
      scoreXML.replace('<divisions>2', '<divisions>0'),
      scoreXML.replace('<backup><duration>4', '<backup><duration>12'),
      scoreXML.replace('<step>D', '<step>Z'),
    ]) {
      await expect(readScore(xml(body), 'musicxml')).rejects.toThrow();
    }
    await expect(readScore(xml(' '.repeat(4000001)), 'musicxml')).rejects.toThrow(/limit/);
  });
});

it('plays the same pitches and onsets from all four score formats', async () => {
  const results = await Promise.all(
    musicSamples().map(({ bytes, formats }) =>
      readScore(byteSource(typeof bytes === 'string' ? strToU8(bytes) : bytes), formats[0]!),
    ),
  );
  expect(results[0]!.tracks).toEqual(['Flute', 'Cello']);
  expect(results[0]!.notes).toHaveLength(37);
  expect(results[0]!.duration).toBe(8);
  const performance = (score: (typeof results)[number]) =>
    score.notes.map(({ track, pitch, start, end }) => [track, pitch, start, end]);
  for (const result of results.slice(1))
    expect(performance(result)).toEqual(performance(results[0]!));
});
