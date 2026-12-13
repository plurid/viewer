import type { Note } from '../../../domain/previews/music/timeline';

/** Skip groups that ended before the cursor, including while seeking backwards. */
export function noteIndex(notes: Note[]) {
  const block = 256;
  const ends = new Array<number>(Math.ceil(notes.length / block)).fill(0);
  notes.forEach(({ end }, index) => {
    const group = Math.floor(index / block);
    ends[group] = Math.max(ends[group]!, end);
  });
  function lowerBound(at: number) {
    let a = 0,
      b = notes.length;
    while (a < b) {
      const mid = Math.floor((a + b) / 2);
      if (notes[mid]!.start < at) a = mid + 1;
      else b = mid;
    }
    return a;
  }
  return (at: number) => {
    const after = lowerBound(at + 1e-7);
    const current: Note[] = [];
    for (let group = 0; group * block < after && current.length < 24; group++) {
      if (ends[group]! <= at) continue;
      const end = Math.min(after, (group + 1) * block);
      for (let i = group * block; i < end && current.length < 24; i++) {
        const note = notes[i]!;
        if (note.end > at) current.push(note);
      }
    }
    return {
      current,
      previous: notes[lowerBound(at - 1e-7) - 1]?.start,
      next: notes[after]?.start,
    };
  };
}
