import { tr, currentLanguage } from '@/domain/language/text';
import { useMemo, useState } from 'react';
import { plural } from '@/domain/plural';
import type { Score } from '@/domain/previews/music/timeline';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { Icon } from '@/renderer/ui/Icon';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { BinaryDocument } from '@/renderer/previews/binary/BinaryDocument';
import { binaryLoader } from '@/renderer/previews/binary/reader';
import { useSelectionReader } from '@/renderer/previews/controls';
import { usePreviewState } from '@/renderer/previews/state';
import { PianoRoll, clock, pitchName } from '@/renderer/previews/music/PianoRoll';
import { noteIndex } from '@/renderer/previews/music/notes';
import { usePlayback } from '@/renderer/previews/music/use-playback';
import '@/renderer/previews/music/music.css';

const load = binaryLoader<Score>(
  () =>
    new Worker(new URL('../music/score.worker.ts', import.meta.url), {
      type: 'module',
      name: currentLanguage(),
    }),
  tr('Score reader'),
);

function Player({ score, context }: { score: Score; context: PreviewContext }) {
  const [selected, select] = usePreviewState(context, 'music.part', -1);
  const [zoom, setZoom] = useState(true);
  const track = Number.isInteger(selected) && score.tracks[selected] ? selected : -1;
  const choices = useMemo(
    () => [
      { label: tr('All parts'), value: '-1' },
      ...score.tracks.map((label, index) => ({
        label,
        value: String(index),
        detail: tr('Part {value}', { value: index + 1 }),
      })),
    ],
    [score],
  );
  const notes = useMemo(
    () => (track < 0 ? score.notes : score.notes.filter((note) => note.track === track)),
    [track, score],
  );
  const locate = useMemo(() => noteIndex(notes), [notes]);
  const { position, playing, pause, play, seek, error } = usePlayback(
    context,
    notes,
    score.duration,
  );
  const { previous, next, current } = locate(position);
  const tempo = score.tempos.findLast((change) => change.start <= position);
  const bpm = tempo ? Math.round(tempo.bpm * 10) / 10 + ' BPM' : '';
  const title = score.title || context.resource.entry.name;
  const part = choices[track + 1]!.label;
  const toggle = playing ? tr('Pause') : tr('Play');
  useSelectionReader(() => ({
    name: 'Score position',
    text: [
      title + ' · ' + part,
      position.toFixed(3) + ' s · ' + bpm,
      ...current.map(
        (note) =>
          score.tracks[note.track] +
          ' · ' +
          pitchName(note.pitch) +
          ' · ' +
          note.start.toFixed(3) +
          ' to ' +
          note.end.toFixed(3) +
          ' s',
      ),
      ...(!current.length ? [tr('Rest')] : []),
    ].join('\n'),
    anchor: { kind: 'media', seconds: position },
  }));
  return (
    <section className="music-viewer" aria-label={tr('Score')}>
      <div className="music-tools">
        <strong title={title}>{title}</strong>
        {score.tracks.length > 1 ? (
          <ChoiceButton
            label={tr('Part{music}', { music: '' })}
            value={String(track)}
            choices={choices}
            onChoose={(value) => {
              pause();
              select(Number(value));
            }}
          />
        ) : (
          score.tracks[0] !== title && <span>{score.tracks[0]}</span>
        )}
        {score.duration > 12 && (
          <button aria-pressed={!zoom} onClick={() => setZoom(!zoom)}>
            {tr('Full score')}
          </button>
        )}
      </div>
      <div className="music-facts tabular">
        <span>{plural(notes.length, 'note', 'notes')}</span>
        <span>{bpm}</span>
        <strong aria-label={tr('Sounding notes')}>
          {current.length ? current.map((note) => pitchName(note.pitch)).join('  ') : tr('Rest')}
        </strong>
      </div>
      <PianoRoll
        notes={notes}
        duration={score.duration}
        position={position}
        zoom={zoom}
        seek={seek}
      />
      <div className="music-transport">
        <button
          aria-label={tr('Previous note')}
          title={tr('Previous note')}
          disabled={previous === undefined}
          onClick={() => seek(previous ?? 0)}
        >
          <Icon name="left" />
        </button>
        <button
          aria-label={toggle}
          title={tr('{toggle} synthesized notes', { toggle })}
          disabled={!context.interactive}
          onClick={playing ? pause : play}
        >
          <Icon name={playing ? 'pause' : 'play'} />
        </button>
        <button
          aria-label={tr('Next note')}
          title={tr('Next note')}
          disabled={next === undefined}
          onClick={() => seek(next ?? 0)}
        >
          <Icon name="right" />
        </button>
        <input
          type="range"
          min={0}
          max={score.duration}
          step={0.01}
          aria-label={tr('Score position')}
          aria-valuetext={clock(position)}
          value={position}
          onChange={(event) => seek(Number(event.target.value))}
        />
        <span className="muted tabular">
          {clock(position)} / {clock(score.duration)}
        </span>
      </div>
      {error && (
        <div role="alert" className="inline-warning">
          {tr('Audio playback failed. Check your sound output and try again.')}
        </div>
      )}
    </section>
  );
}

export default function MusicPreview(context: PreviewContext) {
  return (
    <BinaryDocument context={context} label={tr('score')} load={load}>
      {(score) => <Player key={context.resource.id} score={score} context={context} />}
    </BinaryDocument>
  );
}
