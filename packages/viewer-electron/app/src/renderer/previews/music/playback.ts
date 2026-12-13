import type { Note } from '../../../domain/previews/music/timeline';

function sound(context: AudioContext, note: Note, origin: number) {
  const start = Math.max(context.currentTime, origin + note.start);
  const end = origin + note.end;
  if (end <= start) return;
  const tone = context.createOscillator();
  const level = context.createGain();
  tone.frequency.value = 440 * 2 ** ((note.pitch - 69) / 12);
  const amplitude = (0.045 * note.velocity) / 127;
  const fade = Math.min(0.022, (end - start) / 3);
  level.gain.setValueAtTime(0, start);
  level.gain.linearRampToValueAtTime(amplitude, start + Math.min(0.008, fade));
  level.gain.setValueAtTime(amplitude, end - fade);
  level.gain.linearRampToValueAtTime(0, end);
  tone.connect(level);
  level.connect(context.destination);
  tone.start(start);
  tone.stop(end);
}

/** Schedule only a short window and cap simultaneous voices, including sustained notes. */
export async function playNotes(
  notes: readonly Note[],
  from: number,
  duration: number,
  signal: AbortSignal,
  progress: (seconds: number) => void,
) {
  signal.throwIfAborted();
  const audio = new AudioContext();
  let timer: ReturnType<typeof setInterval> | undefined;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    signal.removeEventListener('abort', close);
    void audio.close().catch(() => {});
  }
  signal.addEventListener('abort', close, { once: true });
  try {
    await audio.resume();
    if (closed) return;
    const origin = audio.currentTime - from;
    let active: number[] = [];
    let cursor = 0;
    await new Promise<void>((resolve, reject) => {
      const finish = () => resolve();
      signal.addEventListener('abort', finish, { once: true });
      function update() {
        if (closed) return;
        try {
          const at = audio.currentTime - origin;
          if (at >= duration) {
            signal.removeEventListener('abort', finish);
            progress(duration);
            return resolve();
          }
          active = active.filter((end) => end > at);
          while (cursor < notes.length && notes[cursor]!.start < at + 0.15) {
            const note = notes[cursor++]!;
            if (note.end <= at || active.length >= 24) continue;
            sound(audio, note, origin);
            active.push(note.end);
          }
          progress(at);
        } catch (error) {
          signal.removeEventListener('abort', finish);
          reject(error);
        }
      }
      timer = setInterval(update, 40);
      update();
    });
  } finally {
    close();
  }
}
