import { tr } from '@/domain/language/text';
import { errorText } from '@/renderer/ui/error-text';
import { writeSubtitles } from '@/domain/previews/data/subtitles';
import type { WrittenSubtitleFormat } from '@/domain/previews/data/subtitles';
import { joinLines, splitLine } from '@/domain/speech/recordings';
import type { SpeechRecordingEvent } from '@/domain/speech/recordings';
import type { EditableFormat, EditableSubtitles } from '@/domain/previews/data/subtitle-edits';
import {
  nameSpeakers,
  replaceInLines,
  shiftLines,
  speakersOnce,
  startLineAt,
} from '@/domain/previews/data/timed-lines';
import type { TimedLine } from '@/domain/previews/data/timed-lines';
import { baseName, parentPath } from '@/domain/workspaces/planes';
import { holdsUnsaved, MemoryDraft, tellUnsaved } from '@/renderer/editing/memory-draft';
import { announce } from '@/renderer/state/store';

export interface SubtitleLine extends TimedLine {
  id: number;
}
/** Where the caret goes after a line was cut or joined. */
export interface LineCaret {
  id: number;
  at: number;
}

const none: readonly SubtitleLine[] = [];
let count = 0;

/**
 * The subtitles being made for one plane's recording: what was heard so far, the person's
 * corrections with their undo, and the transcription adding to them. In this window's memory until
 * they are saved as a file (ADR 0038).
 */
export class SubtitleDraft extends MemoryDraft<readonly SubtitleLine[]> {
  open = false;
  phase: 'idle' | 'starting' | 'running' = 'idle';
  /** Seconds of the recording heard so far, and its length once it is known. */
  heard = 0;
  duration = 0;
  /** It was read to its end. */
  complete = false;
  error = '';
  /** The file they were just saved as, until the player shows it. */
  file: string | undefined;
  caret: LineCaret | undefined;
  /** What Save… writes. */
  format: WrittenSubtitleFormat = 'srt';
  /** The subtitle or lyric file these lines were opened from. */
  source: { name: string; plainer: boolean } | undefined;
  /** A lyric file's title, artist and other tags. */
  private tags: readonly string[] = [];
  private work: string | undefined;

  constructor(path: string) {
    super(path, none);
  }
  get blank(): boolean {
    return !this.state.some((line) => line.text.trim());
  }

  /** Lets go of everything: making subtitles again starts anew. */
  reset(): void {
    void this.stop().catch(() => {});
    this.open = false;
    this.heard = 0;
    this.duration = 0;
    this.complete = false;
    this.error = '';
    this.format = 'srt';
    this.source = undefined;
    this.tags = [];
    this.saved = none;
    this.restart(none);
  }

  /** Opens the lines of a file that is beside the recording. The file changes only by Save…. */
  edit(name: string, format: EditableFormat, file: EditableSubtitles): void {
    if (this.open) return;
    this.open = true;
    this.complete = true;
    this.format = format;
    this.source = { name, plainer: file.plainer };
    this.tags = file.tags;
    const lines = file.lines.map((line) => ({ ...line, id: ++count }));
    this.saved = lines;
    this.restart(lines);
  }
  choose(format: WrittenSubtitleFormat): void {
    this.format = format;
    this.publish();
  }

  /** Begins to transcribe, or goes on from where it stopped. */
  async start(): Promise<void> {
    if (this.phase !== 'idle') return;
    listen();
    const id = crypto.randomUUID();
    this.work = id;
    running.set(id, this);
    this.open = true;
    this.phase = 'starting';
    this.error = '';
    this.publish();
    try {
      const started = await window.viewer.speech({
        kind: 'recording-begin',
        id,
        path: this.path,
        from: this.heard,
      });
      if (this.work !== id) return;
      if (!started || !('duration' in started))
        throw new Error(tr('The transcription did not start. Try again.'));
      this.duration = started.duration;
      // what was heard may have come first
      this.phase = 'running';
      this.publish();
    } catch (error) {
      if (this.work === id) this.end(errorText(error));
    }
  }

  private end(error = ''): void {
    if (this.work) running.delete(this.work);
    this.work = undefined;
    this.phase = 'idle';
    this.error = error;
    this.publish();
  }

  /** Stops the transcription. What was heard stays, and it can go on from there. */
  async stop(): Promise<void> {
    const id = this.work;
    if (!id) return;
    this.end();
    await window.viewer.speech({ kind: 'recording-stop', id });
  }

  receive(event: SpeechRecordingEvent): void {
    if (event.kind === 'ended') {
      this.complete = !event.reason;
      this.end(event.reason);
      if (this.complete)
        announce(
          tr('The subtitles of {baseName} are ready to correct.', {
            baseName: baseName(this.path),
          }),
        );
      return;
    }
    this.heard = event.seconds;
    // new lines are no correction to undo
    this.restart([...this.state, ...event.lines.map((line) => ({ ...line, id: ++count }))]);
  }

  write(id: number, text: string): void {
    this.change(
      this.state.map((line) => (line.id === id ? { ...line, text } : line)),
      String(id),
    );
  }
  /** Lines that go away or join take no one else's words to their speaker. */
  private rearrange(work: (lines: SubtitleLine[]) => SubtitleLine[]): void {
    this.change(speakersOnce(work(nameSpeakers(this.state))));
  }
  remove(id: number): void {
    this.rearrange((lines) => lines.filter((line) => line.id !== id));
  }
  /** Names who speaks from a line on. An empty name goes on with the speaker before it. */
  speak(id: number, speaker: string): void {
    this.change(
      this.state.map((line) =>
        line.id === id ? { ...line, speaker: speaker || undefined } : line,
      ),
      `speaker ${id}`,
    );
  }
  /** Starts a line at a time of the recording. */
  startAt(id: number, time: number): void {
    this.rearrange((lines) =>
      startLineAt(
        lines,
        lines.findIndex((line) => line.id === id),
        time,
      ),
    );
  }
  /** Moves every line by the same time, in milliseconds. */
  shift(by: number): void {
    if (by) this.change(shiftLines(this.state, by));
  }
  /** Replaces words in every line, and says in how many places. */
  replace(find: string, replacement: string, wholeWords: boolean): number {
    const { lines, count: places } = replaceInLines(this.state, find, replacement, { wholeWords });
    if (places) this.change(lines);
    return places;
  }
  /** Cuts a line in two at the caret. */
  split(id: number, at: number): void {
    const line = this.state.find((item) => item.id === id);
    if (!line?.text.slice(0, at).trim() || !line.text.slice(at).trim()) return;
    const [first, second] = splitLine(line, at);
    const next = { ...second, id: ++count };
    this.caret = { id: next.id, at: 0 };
    this.change(
      this.state.flatMap((item) => (item === line ? [{ ...line, ...first }, next] : [item])),
    );
  }
  /** Joins a line to the one before it. */
  join(id: number): void {
    const index = this.state.findIndex((line) => line.id === id);
    if (index < 1) return;
    const before = this.state[index - 1]!;
    this.caret = { id: before.id, at: before.text ? before.text.length + 1 : 0 };
    this.rearrange((lines) => {
      const [first, second] = [lines[index - 1]!, lines[index]!];
      return lines.toSpliced(index - 1, 2, { ...first, ...joinLines(first, second) });
    });
  }

  shown(): void {
    this.file = undefined;
  }

  /** Asks where the subtitles go, beside the recording to begin with. */
  async save(): Promise<boolean> {
    const { format, source } = this;
    const state = this.state;
    const session = crypto.randomUUID();
    const text = writeSubtitles(state, format, this.tags);
    // an edited file is offered its own name: the save panel asks before it replaces one
    const own = source?.name.toLowerCase().endsWith('.' + format) ? source.name : undefined;
    const target = own
      ? `${parentPath(this.path).replace(/\/$/, '')}/${own}`
      : await freeName(this.path, format);
    try {
      const saved = await window.viewer.textSaveAs(text, target, session);
      if (!saved) return false;
      this.file = saved.file;
      this.markSaved(state);
      return true;
    } finally {
      await window.viewer.textEditEnd(session).catch(() => {});
    }
  }
}

/** A name that shows with the recording, and is not the name of subtitles already there. */
async function freeName(recording: string, format: WrittenSubtitleFormat): Promise<string> {
  const stem = baseName(recording).replace(/\.[^.]+$/, '');
  const folder = parentPath(recording).replace(/\/$/, '');
  const plain = `${folder}/${stem}.${format}`;
  const taken = await window.viewer.stat(plain).then(
    () => true,
    () => false,
  );
  return taken ? `${folder}/${stem}.transcript.${format}` : plain;
}

const running = new Map<string, SubtitleDraft>();
let listening = false;
function listen(): void {
  if (listening) return;
  listening = true;
  window.viewer.onEvent((event) => {
    if (event.type === 'speech-recording') running.get(event.event.id)?.receive(event.event);
  });
}

const drafts = new Map<string, SubtitleDraft>();
const key = (paneID: string, path: string) => `${paneID}\n${path}`;
/** The subtitles of a plane's recording, kept while the plane shows something else. */
export function subtitleDraft(paneID: string, path: string): SubtitleDraft {
  const held = drafts.get(key(paneID, path));
  if (held) return held;
  const draft = new SubtitleDraft(path);
  drafts.set(key(paneID, path), draft);
  return draft;
}
export function heldSubtitleDraft(paneID: string, path: string): SubtitleDraft | undefined {
  return drafts.get(key(paneID, path));
}
/** Lets a plane's subtitles go, with a transcription still adding to them. */
export function discardSubtitleDraft(paneID: string, path: string): void {
  const draft = drafts.get(key(paneID, path));
  if (!draft) return;
  drafts.delete(key(paneID, path));
  draft.reset();
  tellUnsaved();
}
holdsUnsaved('subtitles', () =>
  [...drafts.values()].filter((draft) => draft.dirty).map((draft) => baseName(draft.path)),
);
