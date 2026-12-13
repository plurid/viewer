import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { formatSubtitleTime, type SubtitleCue } from '../../../domain/previews/data/subtitles';
import { plural } from '../../../domain/plural';
import './transcript.css';

interface Props {
  media: RefObject<HTMLMediaElement | null>;
  cues: SubtitleCue[];
  audio: boolean;
  open: boolean;
  close(): void;
}

const pageSize = 80;
function atTime(cues: SubtitleCue[], time: number) {
  let start = 0,
    end = cues.length;
  while (start < end) {
    const mid = Math.floor((start + end) / 2);
    if (cues[mid]!.start > time) end = mid;
    else start = mid + 1;
  }
  return start - 1;
}

export function Transcript({ media, cues, audio, open, close }: Props) {
  const [query, search] = useState('');
  const [time, setTime] = useState(0);
  const [page, setPage] = useState<number>();
  const body = useRef<HTMLDivElement>(null);
  const pattern = query.trim().toLowerCase();
  const matches = useMemo(
    () =>
      pattern
        ? cues.filter(
            (cue) =>
              cue.text.toLowerCase().includes(pattern) ||
              cue.speaker?.toLowerCase().includes(pattern) ||
              formatSubtitleTime(cue.start).includes(pattern),
          )
        : cues,
    [pattern, cues],
  );

  const index = atTime(cues, time);
  const current = index < 0 ? undefined : cues[index];
  const active = current && current.end > time ? current : undefined;
  const follow = page === undefined && !pattern;
  const first = page ?? (pattern ? 0 : Math.max(0, Math.floor(index / pageSize) * pageSize));
  const shown = matches.slice(first, first + pageSize);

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
  }, [media, cues, audio]);

  useEffect(() => {
    const scroller = body.current;
    if (!scroller) return;
    if (follow && active) {
      const row = scroller.querySelector<HTMLElement>('[aria-current="time"]');
      if (
        row &&
        (row.offsetTop < scroller.scrollTop ||
          row.offsetTop + row.offsetHeight > scroller.scrollTop + scroller.clientHeight)
      )
        scroller.scrollTop = row.offsetTop - (scroller.clientHeight - row.offsetHeight) / 2;
    }
  }, [active, follow, open, first]);
  useEffect(() => {
    if (!follow && body.current) body.current.scrollTop = 0;
  }, [first, pattern, follow]);

  if (!open)
    return audio ? (
      <p className="media-line" title={active?.text}>
        {active?.text}
      </p>
    ) : null;

  function seek(cue: SubtitleCue) {
    const player = media.current;
    if (!player) return;
    // Chromium can paint both cues when paused exactly at their shared endpoint.
    const shared = !audio && cues.some((other) => other.end === cue.start);
    const inside = shared ? Math.min(1, (cue.end - cue.start) / 2) : 0;
    const seconds = (cue.start + inside) / 1000;
    if (Number.isFinite(player.duration) && seconds > player.duration) return;
    player.currentTime = seconds;
    setTime(cue.start);
  }

  return (
    <section className="media-transcript" aria-label="Transcript">
      <div className="media-search">
        <input
          type="search"
          aria-label="Search transcript"
          placeholder="Search transcript"
          value={query}
          onChange={(event) => {
            search(event.target.value);
            setPage(undefined);
          }}
        />
        <span className="muted tabular" role="status">
          {plural(matches.length, 'line')}
        </span>
        {matches.length > pageSize && (
          <>
            <button
              aria-label="Previous lines"
              disabled={!first}
              onClick={() => setPage(first - pageSize)}
            >
              Previous
            </button>
            <button
              aria-label="Next lines"
              disabled={first + pageSize >= matches.length}
              onClick={() => setPage(first + pageSize)}
            >
              Next
            </button>
          </>
        )}
        {!follow && (
          <button
            onClick={() => {
              search('');
              setPage(undefined);
            }}
          >
            Follow
          </button>
        )}
        <button onClick={close} aria-label="Close transcript">
          Close
        </button>
      </div>
      <div ref={body} className="media-lines">
        {shown.map((cue) => (
          <button
            key={cue.index}
            aria-current={cue === active ? 'time' : undefined}
            onClick={() => seek(cue)}
            title="Jump to this line"
          >
            <time className="tabular">{formatSubtitleTime(cue.start)}</time>
            <span>
              {cue.speaker && <strong>{cue.speaker} · </strong>}
              {cue.text}
            </span>
          </button>
        ))}
        {!matches.length && <p className="muted">No matching lines.</p>}
      </div>
    </section>
  );
}
