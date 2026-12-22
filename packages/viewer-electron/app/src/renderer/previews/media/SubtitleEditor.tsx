import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, RefObject } from 'react';
import type { WrittenSubtitleFormat } from '@/domain/previews/data/subtitles';
import { speakersOf } from '@/domain/previews/data/timed-lines';
import { clockTime } from '@/domain/live-input/transcript';
import { plural } from '@/domain/plural';
import { SegmentedControl } from '@/renderer/ui/ChoiceMenu';
import { Button, IconButton } from '@/renderer/ui/primitives';
import { report } from '@/renderer/state/store';
import { SubtitleAdjust } from './SubtitleAdjust';
import type { SubtitleDraft, SubtitleLine } from './subtitle-drafts';
import type { SubtitleMaking } from './useSubtitleDraft';
import './subtitle-editor.css';

const pageSize = 80;
const formats = [
  { value: 'srt', label: tr('SRT') },
  { value: 'vtt', label: tr('VTT') },
  { value: 'lrc', label: tr('LRC') },
];

/** The place of the line playing at a time, or the last one before it. */
function lineAt(lines: readonly SubtitleLine[], milliseconds: number): number {
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (lines[middle]!.start > milliseconds) high = middle;
    else low = middle + 1;
  }
  return low - 1;
}

function Line({
  line,
  draft,
  current,
  locked,
  speaker,
  seek,
  now,
  next,
}: {
  line: SubtitleLine;
  draft: SubtitleDraft;
  current: boolean;
  locked: boolean;
  /** Who speaks here, by this line or one before it; undefined where speakers are not named. */
  speaker?: string;
  seek(): void;
  /** The player's time, in milliseconds. */
  now(): number;
  /** Goes on to the line after this one. */
  next(): void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (draft.caret?.id !== line.id || !field.current) return;
    field.current.focus();
    field.current.setSelectionRange(draft.caret.at, draft.caret.at);
    draft.caret = undefined;
  });
  const keys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const { selectionStart, selectionEnd } = event.currentTarget;
    // with the recording playing: a line starts now, and the next one waits for its turn
    if (event.key === 'Enter' && event.altKey && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      draft.startAt(line.id, now());
      next();
      return;
    }
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      draft.split(line.id, selectionStart);
    } else if (event.key === 'Backspace' && !selectionStart && !selectionEnd) {
      event.preventDefault();
      draft.join(line.id);
    }
  };
  return (
    <li aria-current={current ? 'time' : undefined}>
      <button className="tabular subtitle-time" title={tr('Play from this line')} onClick={seek}>
        {clockTime(line.start / 1000)}
      </button>
      {speaker !== undefined && (
        <input
          className="subtitle-speaker"
          aria-label={tr('Speaker at {clockTime}', { clockTime: clockTime(line.start / 1000) })}
          value={line.speaker ?? ''}
          placeholder={speaker || tr('Speaker')}
          readOnly={locked}
          onChange={(event) => draft.speak(line.id, event.target.value)}
        />
      )}
      <textarea
        ref={field}
        rows={1}
        aria-label={tr('Line at {clockTime}', { clockTime: clockTime(line.start / 1000) })}
        value={line.text}
        readOnly={locked}
        onChange={(event) => draft.write(line.id, event.target.value)}
        onKeyDown={locked ? undefined : keys}
      />
      {!locked && (
        <>
          <IconButton
            icon="clock"
            label={tr('Start this line at the player’s time (⌥Return)')}
            onClick={() => draft.startAt(line.id, now())}
          />
          <IconButton
            icon="close"
            label={tr('Remove this line')}
            onClick={() => draft.remove(line.id)}
          />
        </>
      )}
    </li>
  );
}

/** What is said in a recording, as it is heard and then to correct, under its player. */
export function SubtitleEditor({
  making,
  media,
}: {
  making: SubtitleMaking & { draft: SubtitleDraft };
  media: RefObject<HTMLMediaElement | null>;
}) {
  const { draft } = making;
  const lines = draft.state;
  const [adjusting, setAdjusting] = useState(false);
  const [naming, setNaming] = useState<boolean>();
  const [time, setTime] = useState(0);
  const [page, setPage] = useState<number>();
  const list = useRef<HTMLOListElement>(null);
  const busy = draft.phase !== 'idle';

  useEffect(() => {
    const player = media.current;
    if (!player) return;
    const sync = () => setTime(Math.round(player.currentTime * 1000));
    sync();
    player.addEventListener('timeupdate', sync);
    player.addEventListener('seeked', sync);
    return () => {
      player.removeEventListener('timeupdate', sync);
      player.removeEventListener('seeked', sync);
    };
  }, [media]);

  const index = lineAt(lines, time);
  const current = index >= 0 && lines[index]!.end > time ? lines[index] : undefined;
  // while it is heard the newest lines show; then the page being played, until another is chosen
  const place = busy ? lines.length - 1 : index;
  const last = Math.max(0, Math.floor((lines.length - 1) / pageSize) * pageSize);
  const first = Math.min(last, page ?? Math.max(0, Math.floor(place / pageSize) * pageSize));
  const shown = lines.slice(first, first + pageSize);
  const named = useMemo(
    () => (lines.some((line) => line.speaker) ? speakersOf(lines) : []),
    [lines],
  );
  const speakers = naming ?? named.length > 0;

  useEffect(() => {
    const scroller = list.current;
    if (scroller && busy) scroller.scrollTop = scroller.scrollHeight;
  }, [busy, lines.length]);
  const currentID = current?.id;
  useEffect(() => {
    // a line being corrected stays where it is
    if (currentID === undefined || list.current?.contains(document.activeElement)) return;
    const row = list.current?.querySelector('[aria-current="time"]');
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [currentID]);

  const seek = (line: SubtitleLine) => {
    if (media.current) media.current.currentTime = (line.start + 1) / 1000;
  };
  const now = () => Math.round((media.current?.currentTime ?? 0) * 1000);
  const goTo = (at: number) =>
    list.current?.querySelectorAll<HTMLTextAreaElement>('textarea')[at - first]?.focus();
  const heard = clockTime(draft.heard);
  const length = clockTime(draft.duration || 0);
  const partial = !busy && !draft.complete && draft.heard > 0;
  const problem = !!draft.error && (
    <>
      <span role="alert">{trMessage(draft.error)}</span>
      {/Settings → Speech/.test(draft.error) && (
        <Button
          variant="secondary"
          onClick={() => void window.viewer.openSettings('settings.speech')}
        >
          {tr('Open Speech Settings')}
        </Button>
      )}
    </>
  );
  return (
    <section className="subtitle-editor" aria-label={tr('Subtitles')}>
      <div className="subtitle-bar">
        {busy ? (
          <>
            <span role="status">
              {draft.phase === 'starting' && !draft.heard
                ? tr('Loading the speech model…')
                : draft.duration
                  ? tr('Transcribing {heard} of {length}', { heard, length })
                  : tr('Transcribing {heard}', { heard })}
            </span>
            <progress
              aria-label={tr('Transcribed')}
              max={draft.duration || 1}
              value={draft.duration ? draft.heard : 0}
            />
            <Button variant="secondary" onClick={making.stop}>
              {tr('Stop')}
            </Button>
          </>
        ) : (
          <>
            {!lines.length && problem ? (
              problem
            ) : (
              <span className="muted tabular" role="status">
                {partial
                  ? draft.duration
                    ? tr('Stopped at {heard} of {length}', { heard, length })
                    : tr('Stopped at {heard}', { heard })
                  : plural(lines.length, 'line')}
              </span>
            )}
            {(partial || (!draft.complete && !lines.length)) && (
              <Button variant="secondary" onClick={making.start}>
                {partial ? tr('Continue') : tr('Try Again')}
              </Button>
            )}
            {lines.length > pageSize && (
              <span className="subtitle-pages">
                <Button
                  variant="secondary"
                  disabled={!first}
                  aria-label={tr('Previous lines')}
                  onClick={() => setPage(first - pageSize)}
                >
                  {tr('Previous')}
                </Button>
                <Button
                  variant="secondary"
                  disabled={first >= last}
                  aria-label={tr('Next lines')}
                  onClick={() => setPage(first + pageSize)}
                >
                  {tr('Next')}
                </Button>
              </span>
            )}
            <span className="subtitle-end">
              {!!lines.length && (
                <Button
                  variant="secondary"
                  aria-pressed={adjusting}
                  onClick={() => setAdjusting(!adjusting)}
                >
                  {tr('Adjust…')}
                </Button>
              )}
              {!draft.blank && (
                <>
                  <SegmentedControl
                    label={tr('Subtitle format')}
                    value={draft.format}
                    choices={formats}
                    onChoose={(value) => draft.choose(value as WrittenSubtitleFormat)}
                  />
                  <Button variant="primary" onClick={() => void draft.save().catch(report)}>
                    {tr('Save…')}
                  </Button>
                </>
              )}
              <Button variant="secondary" onClick={making.done}>
                {tr('Done')}
              </Button>
            </span>
          </>
        )}
      </div>
      {adjusting && !busy && !!lines.length && (
        <SubtitleAdjust draft={draft} speakers={speakers} setSpeakers={setNaming} />
      )}
      {draft.source?.plainer && (
        <p className="muted subtitle-problem">
          {tr('Saving keeps the words and times of {name}, not its styling or positions.', {
            name: draft.source.name,
          })}
        </p>
      )}
      {!!lines.length && problem && <p className="subtitle-problem">{problem}</p>}
      {lines.length ? (
        <ol ref={list} className="subtitle-lines">
          {shown.map((line, place) => (
            <Line
              key={line.id}
              line={line}
              draft={draft}
              current={line === current}
              locked={busy}
              speaker={speakers ? (named[first + place] ?? '') : undefined}
              seek={() => seek(line)}
              now={now}
              next={() => goTo(first + place + 1)}
            />
          ))}
        </ol>
      ) : (
        draft.complete && (
          <p className="muted subtitle-none">{tr('Nobody speaks in this recording.')}</p>
        )
      )}
    </section>
  );
}
