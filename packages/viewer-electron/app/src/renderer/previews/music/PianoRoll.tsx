import { tr } from '@/domain/language/text';
import { useMemo } from 'react';
import type { Note } from '@/domain/previews/music/timeline';

const labels = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const colors = [
  'var(--accent)',
  'var(--syntax-string)',
  'var(--syntax-keyword)',
  'var(--syntax-number)',
];

export function pitchName(value: number) {
  const pitch = Math.round(value);
  const cents = Math.round((value - pitch) * 100);
  return (
    labels[pitch % 12]! +
    (Math.floor(pitch / 12) - 1) +
    (cents ? (cents > 0 ? '+' : '') + cents + '¢' : '')
  );
}

export function clock(seconds: number) {
  const tenths = Math.round(seconds * 10);
  return (
    Math.floor(tenths / 600) +
    ':' +
    String(Math.floor(tenths / 10) % 60).padStart(2, '0') +
    '.' +
    (tenths % 10)
  );
}

function notation(notes: Note[], from: number, span: number) {
  const high = Math.ceil(notes.reduce((top, n) => Math.max(top, n.pitch), 0)) + 2;
  const low = Math.floor(notes.reduce((bottom, n) => Math.min(bottom, n.pitch), 127)) - 2;
  const rows = Math.max(12, high - low + 1);
  const first = Math.max(0, low - Math.floor((rows - (high - low + 1)) / 2));
  const top = first + rows - 1;
  const paths = colors.map(() => '');
  for (const note of notes) {
    if (note.start >= from + span) break;
    if (note.end <= from) continue;
    const left = Math.round((1000 * (Math.max(note.start, from) - from)) / span);
    const right = Math.round((1000 * (Math.min(note.end, from + span) - from)) / span);
    const row = Math.round((top - note.pitch) * 10);
    const width = Math.max(1, right - left - 1);
    paths[note.track % colors.length] +=
      'M' + left + ' ' + (row + 1) + 'h' + width + 'v8h-' + width + 'Z';
  }
  return { paths, rows, top };
}

export function PianoRoll({
  notes,
  position,
  duration,
  zoom,
  seek,
}: {
  notes: Note[];
  position: number;
  duration: number;
  zoom: boolean;
  seek(seconds: number): void;
}) {
  const span = zoom ? Math.min(duration, 12) : duration;
  const from = Math.min(duration - span, Math.floor(position / span) * span);
  const { rows, top, paths } = useMemo(() => notation(notes, from, span), [notes, from, span]);
  const keys = Array.from({ length: rows }, (_, index) => top - index);
  return (
    <div className="piano-roll" role="img" aria-label={tr('Piano roll')}>
      <div className="piano-keyboard">
        {keys.map((pitch) => (
          <span key={pitch} className={labels[pitch % 12]!.endsWith('♯') ? 'black-key' : ''}>
            {pitch % 12 === 0 && pitchName(pitch)}
          </span>
        ))}
      </div>
      <div
        className="piano-notes"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          const rect = event.currentTarget.getBoundingClientRect();
          if (rect.width) seek(from + ((event.clientX - rect.left) / rect.width) * span);
        }}
      >
        <svg viewBox={'0 0 1000 ' + rows * 10} preserveAspectRatio="none" aria-hidden="true">
          {keys.map(
            (pitch, index) =>
              pitch % 12 === 0 && (
                <path
                  key={pitch}
                  d={'M0 ' + (index + 1) * 10 + 'h1000'}
                  stroke="var(--line)"
                  vectorEffect="non-scaling-stroke"
                />
              ),
          )}
          {paths.map((d, index) => d && <path key={index} d={d} fill={colors[index]} />)}
        </svg>
        <span className="piano-playhead" style={{ left: ((position - from) / span) * 100 + '%' }} />
        <div className="piano-scale muted tabular">
          {[0, 0.25, 0.5, 0.75, 1].map((n) => (
            <span key={n}>{clock(from + span * n)}</span>
          ))}
        </div>
      </div>
    </div>
  );
}
