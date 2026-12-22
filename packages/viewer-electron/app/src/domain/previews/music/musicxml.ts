import { elements, field, tag } from '@/domain/previews/data/elements';
import type { XMLNode } from '@/domain/previews/data/xml';
import { invalidScore, Timeline, type Note } from './timeline';

const steps = new Map(Object.entries({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }));
const beats = new Map(
  Object.entries({ whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25, '32nd': 0.125 }),
);
const child = (node: XMLNode | undefined, name: string) => elements(node, name)[0];

function numeric(text: string) {
  if (!text.trim() || !Number.isFinite(Number(text))) invalidScore();
  return Number(text);
}

function tempo(node: XMLNode) {
  const sound = tag(node) === 'sound' ? node : child(node, 'sound');
  if (sound?.attributes.tempo && Number(sound.attributes.tempo) > 0)
    return numeric(sound.attributes.tempo);
  const mark = child(child(node, 'direction-type'), 'metronome');
  const unit = beats.get(field(mark, 'beat-unit'));
  const bpm = Number(field(mark, 'per-minute'));
  if (!unit || !(bpm > 0)) return;
  return bpm * unit * (2 - 0.5 ** elements(mark, 'beat-unit-dot').length);
}

class Part {
  private divisions = 1;
  private transpose = 0;
  private ties = new Map<string, Note>();

  constructor(
    private readonly score: Timeline,
    private readonly track: number,
  ) {}

  private attributes(node: XMLNode) {
    const divisions = field(node, 'divisions');
    if (divisions) this.divisions = numeric(divisions);
    if (this.divisions <= 0) invalidScore();
    const transpose = child(node, 'transpose');
    if (transpose)
      this.transpose =
        numeric(field(transpose, 'chromatic') || '0') +
        12 * numeric(field(transpose, 'octave-change') || '0');
  }

  private pitched(node: XMLNode, start: number, end: number) {
    const tone = child(node, 'pitch');
    if (!tone || child(node, 'cue')) return;
    const step = steps.get(field(tone, 'step')) ?? invalidScore();
    const pitch =
      (numeric(field(tone, 'octave')) + 1) * 12 +
      step +
      this.transpose +
      numeric(field(tone, 'alter') || '0');
    const id = [pitch, field(node, 'voice'), field(node, 'staff')].join('/');
    const ties = elements(node, 'tie').map((tie) => tie.attributes.type);
    const previous = ties.includes('stop') && this.ties.get(id);
    const note =
      previous && Math.abs(previous.end - start) < 1e-6
        ? { ...previous, end }
        : { pitch, start, end, track: this.track, velocity: 80 };
    if (previous && note.start !== previous.start) this.score.note(previous);
    if (ties.includes('start')) this.ties.set(id, note);
    else {
      this.ties.delete(id);
      this.score.note(note);
    }
  }

  measure(measure: XMLNode, start: number) {
    let at = start,
      base = start,
      end = start;
    for (const node of elements(measure)) {
      const kind = tag(node);
      if (kind === 'attributes') this.attributes(node);
      else if (kind === 'direction' || kind === 'sound') {
        const bpm = tempo(node);
        if (bpm) this.score.tempo(at + numeric(field(node, 'offset') || '0') / this.divisions, bpm);
      } else if (kind === 'note' || kind === 'backup' || kind === 'forward') {
        if (child(node, 'grace')) continue;
        const duration = numeric(field(node, 'duration')) / this.divisions;
        if (!(duration > 0)) invalidScore();
        if (kind === 'backup') {
          at -= duration;
          if (at < start - 1e-6) invalidScore();
          if (at < start) at = start;
        } else if (kind === 'forward') at += duration;
        else {
          if (!child(node, 'chord')) {
            base = at;
            at += duration;
          }
          this.pitched(node, base, base + duration);
          end = Math.max(end, base + duration);
        }
        end = Math.max(end, at);
      }
    }
    return end;
  }

  finish() {
    this.ties.forEach((note) => this.score.note(note));
  }
}

export function readMusicXML(root: XMLNode) {
  const score = new Timeline();
  score.title = field(child(root, 'work'), 'work-title') || field(root, 'movement-title');
  const names = new Map(
    elements(child(root, 'part-list'), 'score-part').map((part) => [
      part.attributes.id,
      field(part, 'part-name'),
    ]),
  );
  const parts = new Map<string, Part>();
  function part(node: XMLNode) {
    const id = node.attributes.id ?? invalidScore();
    let result = parts.get(id);
    if (!result) {
      result = new Part(score, score.track(names.get(id) || id));
      parts.set(id, result);
    }
    return result;
  }

  // Group by measure position so pickups and incomplete parts share the next downbeat.
  const bars: [Part, XMLNode][][] = [];
  if (tag(root) === 'score-partwise') {
    for (const node of elements(root, 'part')) {
      const owner = part(node);
      elements(node, 'measure').forEach((measure, index) => {
        (bars[index] ??= []).push([owner, measure]);
      });
    }
  } else if (tag(root) === 'score-timewise') {
    for (const bar of elements(root, 'measure'))
      bars.push(elements(bar, 'part').map((node) => [part(node), node]));
  } else invalidScore();
  let start = 0;
  for (const bar of bars) {
    let end = start;
    for (const [instrument, measure] of bar)
      end = Math.max(end, instrument.measure(measure, start));
    score.extend(end);
    start = end;
  }
  parts.forEach((instrument) => instrument.finish());
  return score.finish();
}
