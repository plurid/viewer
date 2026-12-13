export interface Note {
  track: number;
  pitch: number;
  start: number;
  end: number;
  velocity: number;
}

export interface Score {
  title: string;
  tracks: string[];
  duration: number;
  notes: Note[];
  tempos: { start: number; bpm: number }[];
}

export function scoreLimit(): never {
  throw new Error('This score exceeds the local preview limit.');
}

export function invalidScore(): never {
  throw new Error('This score is incomplete or has unsupported timing.');
}

/** Collect quarter-note positions first. Tempo changes can be in a separate part. */
export class Timeline {
  title = '';
  private readonly names: string[] = [];
  private readonly notes: Note[] = [];
  private readonly tempos = new Map<number, number>();
  private length = 0;

  track(name: string) {
    if (this.names.length >= 256) scoreLimit();
    return this.names.push(name.trim().slice(0, 160) || 'Part ' + (this.names.length + 1)) - 1;
  }

  tempo(at: number, bpm: number) {
    if (!Number.isFinite(at) || at < 0 || !Number.isFinite(bpm) || bpm <= 0) invalidScore();
    if (this.tempos.size >= 16000) scoreLimit();
    this.tempos.set(at, bpm);
  }

  extend(at: number) {
    if (!Number.isFinite(at) || at < 0) invalidScore();
    this.length = Math.max(at, this.length);
  }

  note(note: Note) {
    if (this.notes.length >= 100000) scoreLimit();
    if (
      note.pitch < 0 ||
      note.pitch > 127 ||
      !Number.isFinite(note.pitch) ||
      !Number.isFinite(note.start) ||
      note.start < 0 ||
      note.end < note.start
    )
      invalidScore();
    this.extend(note.end);
    if (note.end > note.start) this.notes.push(note);
  }

  finish(fixedSeconds = false): Score {
    if (!this.notes.length) throw new Error('This score has no playable notes.');
    if (!this.tempos.has(0)) this.tempos.set(0, 120);
    const changes = Array.from(this.tempos).sort(([a], [b]) => a - b);
    let at = 0,
      seconds = 0,
      rate = 0.5;
    const points = changes.map(([position, bpm]) => {
      seconds += (position - at) * rate;
      rate = 60 / bpm;
      at = position;
      return { position, start: fixedSeconds ? position : seconds, bpm };
    });
    function time(position: number) {
      if (fixedSeconds) return position;
      let first = 0,
        last = points.length;
      while (last > first + 1) {
        const mid = Math.floor((first + last) / 2);
        if (points[mid]!.position <= position) first = mid;
        else last = mid;
      }
      const point = points[first]!;
      return point.start + ((position - point.position) * 60) / point.bpm;
    }
    const duration = time(this.length);
    if (!Number.isFinite(duration) || duration > 86400) scoreLimit();
    const active = new Set(this.notes.map((note) => note.track));
    const tracks = this.names.filter((_, track) => active.has(track));
    const indices = new Map([...active].sort((a, b) => a - b).map((id, i) => [id, i]));
    const notes = this.notes
      .map(({ track, start, end, ...rest }) => ({
        ...rest,
        track: indices.get(track)!,
        start: time(start),
        end: time(end),
      }))
      .sort((a, b) => a.start - b.start || a.track - b.track || a.pitch - b.pitch);
    return {
      title: this.title.trim().slice(0, 200),
      tracks,
      duration,
      notes,
      tempos: points
        .filter((p, index) => p.start < duration && (!index || points[index - 1]!.bpm !== p.bpm))
        .map(({ start, bpm }) => ({ start, bpm })),
    };
  }
}
