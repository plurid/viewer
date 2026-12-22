import type { Sample } from '@tools/playground/types';
import { sample, zip } from './documents';

const title = 'Daybreak';
const parts = [
  {
    name: 'Flute',
    beats: 0.5,
    notes: [
      64, 67, 69, 72, 71, 0, 67, 64, 62, 65, 69, 72, 71, 67, 65, 62, 60, 64, 67, 71, 74, 0, 71, 67,
      69, 72, 71, 67, 64, 62, 60, 0,
    ],
  },
  { name: 'Cello', beats: 2, notes: [48, 52, 50, 55, 48, 52, 53, 48] },
];

function midi() {
  const name = (label: string) => [0, 255, 3, label.length, ...Buffer.from(label)];
  const tracks = [
    [...name(title), 0, 255, 81, 3, 0x07, 0xa1, 0x20],
    ...parts.map((part, channel) => [
      ...name(part.name),
      0,
      192 + channel,
      channel ? 42 : 73,
      ...part.notes.flatMap((pitch) => {
        const ticks = part.beats * 48;
        return pitch
          ? [0, 144 + channel, pitch, 84, ticks, 128 + channel, pitch, 0]
          : [ticks, 255, 1, 0];
      }),
    ]),
  ];
  return Uint8Array.from([
    ...Buffer.from('MThd'),
    0,
    0,
    0,
    6,
    0,
    1,
    0,
    tracks.length,
    0,
    48,
    ...tracks.flatMap((track) => {
      const length = track.length + 4;
      return [...Buffer.from('MTrk'), 0, 0, length >> 8, length & 255, ...track, 0, 255, 47, 0];
    }),
  ]);
}

function musicxml() {
  const steps = 'C D EF G A B';
  const scores = parts.map(
    ({ name }, i) => '<score-part id="P' + i + '"><part-name>' + name + '</part-name></score-part>',
  );
  const body = parts.map(({ beats, notes }, i) => {
    const measures = Array.from({ length: 4 }, (_, bar) => {
      const events = notes.slice((bar * 4) / beats, ((bar + 1) * 4) / beats).map((value) => {
        const pitch = value
          ? '<pitch><step>' +
            steps[value % 12] +
            '</step><octave>' +
            (Math.floor(value / 12) - 1) +
            '</octave></pitch>'
          : '<rest/>';
        return (
          '<note>' +
          pitch +
          '<duration>' +
          beats * 2 +
          '</duration><type>' +
          (i ? 'half' : 'eighth') +
          '</type></note>'
        );
      });
      const intro =
        '<attributes><divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><sound tempo="120"/>';
      return (
        '<measure number="' + (bar + 1) + '">' + (bar ? '' : intro) + events.join('') + '</measure>'
      );
    });
    return '<part id="P' + i + '">' + measures.join('') + '</part>';
  });
  return (
    '<score-partwise version="4.0"><work><work-title>' +
    title +
    '</work-title></work><part-list>' +
    scores.join('') +
    '</part-list>' +
    body.join('') +
    '</score-partwise>'
  );
}

export function musicSamples(): Sample[] {
  const xml = musicxml();
  const mxl = zip({
    mimetype: 'application/vnd.recordare.musicxml',
    'META-INF/container.xml':
      '<container><rootfiles><rootfile full-path="Score.musicxml" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>',
    'Score.musicxml': xml,
  });
  return ['mid', 'midi', 'musicxml', 'mxl'].map((ext) =>
    sample(
      'previews/music/Daybreak.' + ext,
      [ext],
      'Two-part piano roll',
      'Four bars for flute and cello at 120 BPM.',
      ext === 'mxl' ? mxl : ext === 'musicxml' ? xml : midi(),
    ),
  );
}
