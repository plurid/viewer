/**
 * Subtitles from a recording on the desktop side: a file's sound is decoded a piece at a time, cut
 * into stretches, and what each one says is told with its place in the recording.
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { recordingLimits, recordingLines, splitLine } from '@/domain/speech/recordings';
import type { SpeechRecordingEvent } from '@/domain/speech/recordings';
import { speechRequestSchema } from '@/domain/speech/recognition';
import { startRecognizerSession } from '@/desktop/speech/recognizer-session';
import type { recordingAudio } from '@/desktop/speech/recording-audio';
import { RecordingStretches } from '@/desktop/speech/recording-stretches';
import type { Stretch } from '@/desktop/speech/recording-stretches';
import { RecordingTranscripts } from '@/desktop/speech/recording-transcripts';
import { temporaryRoot } from '@tools/temporary';
import { fakeSpeechHelper } from './support/fake-speech-helper';
import { room, speech, stream, tone } from './support/live-signals';

describe('the lines of a recording', () => {
  it('places each phrase in the recording, one after another', () => {
    const phrases = [
      { start: 0, end: 2400, text: ' Good  morning.' },
      { start: 2400, end: 2400, text: ' Everyone.' },
      { start: 2000, end: 40_000, text: ' Today we look at bridges.' },
    ];
    expect(recordingLines(phrases, 28_000, 40_000)).toEqual([
      { start: 28_000, end: 30_400, text: 'Good morning. Everyone.' },
      { start: 30_400, end: 40_000, text: 'Today we look at bridges.' },
    ]);
  });
  it('leaves out what the engine writes for silence', () => {
    const phrases = [{ start: 0, end: 2000, text: ' [BLANK_AUDIO]' }];
    expect(recordingLines(phrases, 0, 5000)).toEqual([]);
  });
  it('cuts a long phrase after a sentence, then a clause, then a word', () => {
    const text =
      'The span is 1,000.5 metres and the sag is one hundred. How large is the pull in the cable, ' +
      'when the deck is loaded from one end to the other by lorries standing nose to tail?';
    const lines = recordingLines([{ start: 0, end: 16_000, text }], 0, 16_000);
    expect(lines.map((line) => line.text)).toEqual([
      'The span is 1,000.5 metres and the sag is one hundred.',
      'How large is the pull in the cable,',
      'when the deck is loaded from one end to the other by lorries standing nose to tail?',
    ]);
    expect(lines[0]!.start).toBe(0);
    expect(lines.at(-1)!.end).toBe(16_000);
    for (const [index, line] of lines.entries()) {
      expect(line.end).toBeGreaterThan(line.start);
      if (index) expect(line.start).toBe(lines[index - 1]!.end);
    }
  });
  it('cuts a script without spaces between characters, never inside one', () => {
    const lines = recordingLines([{ start: 0, end: 9000, text: '𠮷'.repeat(130) }], 0, 9000);
    expect(lines.map((line) => line.text).join('')).toBe('𠮷'.repeat(130));
    for (const line of lines) {
      expect(line.text.length).toBeLessThanOrEqual(recordingLimits.characters);
      expect(line.text).toMatch(/^𠮷+$/u);
    }
  });
  it('shares the time of a line cut by hand', () => {
    expect(splitLine({ start: 1000, end: 3000, text: 'Good morning' }, 4)).toEqual([
      { start: 1000, end: 1667, text: 'Good' },
      { start: 1667, end: 3000, text: 'morning' },
    ]);
  });
});

describe('the stretches of a recording', () => {
  const cut = (audio: Uint8Array, piece: number) => {
    const stretches = new RecordingStretches();
    const found: Stretch[] = [];
    for (let at = 0; at < audio.byteLength; at += piece)
      found.push(...stretches.push(Buffer.from(audio.subarray(at, at + piece))));
    const rest = stretches.rest();
    return rest ? [...found, rest] : found;
  };
  it('are cut in a pause, and lose nothing', () => {
    // music under the speech, and one pause where only the music plays
    const audio = stream(tone(22, 0.2), tone(1, 0.02), tone(30, 0.2));
    const found = cut(audio, 50_000);
    expect(found[0]!.end).toBeGreaterThan(22);
    expect(found[0]!.end).toBeLessThan(23);
    expect(Buffer.concat(found.map((item) => item.pcm)).equals(Buffer.from(audio))).toBe(true);
    for (const [index, item] of found.entries()) {
      expect(item.end - item.start).toBeLessThanOrEqual(28);
      expect(item.start).toBe(index ? found[index - 1]!.end : 0);
    }
  });
  it('are the same however the sound arrives', () => {
    const audio = stream(speech(70));
    const times = (piece: number) => cut(audio, piece).map((item) => [item.start, item.end]);
    expect(times(4096)).toEqual(times(audio.byteLength));
  });
  it('are none for no sound', () => {
    expect(cut(new Uint8Array(0), 1000)).toEqual([]);
  });
});

it('a request names one file by its whole path, and a place inside the longest recording', () => {
  const request = { kind: 'recording-begin', id: randomUUID(), path: '/Talks/One.m4a', from: 0 };
  expect(speechRequestSchema.safeParse(request).success).toBe(true);
  for (const wrong of [{ path: 'One.m4a' }, { from: -1 }, { from: 90_000 }, { model: 'x' }])
    expect(speechRequestSchema.safeParse({ ...request, ...wrong }).success).toBe(false);
});

function wav(...parts: Int16Array[]): Buffer {
  const pcm = Buffer.from(stream(...parts));
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.byteLength, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.byteLength, 40);
  return Buffer.concat([header, pcm]);
}

const ffmpeg = path.join(
  import.meta.dirname,
  '../assets',
  `viewer-processors-${process.platform}-${process.arch}`,
  'ffmpeg',
);
interface Made {
  audio: boolean;
  duration: number;
  decode: typeof recordingAudio;
}
describe.runIf(existsSync(ffmpeg))('a recording', () => {
  let folder: string;
  let program: { helper: string; library: string };
  let file: string;
  beforeAll(async () => {
    folder = await temporaryRoot('viewer-recording-');
    program = await fakeSpeechHelper(await temporaryRoot('viewer-speech-helper-'));
    file = path.join(folder, 'Lecture.wav');
    await writeFile(file, wav(speech(26), room(1), speech(20)));
  });

  function made(mode = 'ok', { audio = true, duration = 47, decode }: Partial<Made> = {}) {
    const events: SpeechRecordingEvent[] = [];
    const selected = { file: `/generated/${mode}.bin`, model: 'test', recordID: 'record' };
    const models = {
      selectedFile: vi.fn(async () => selected as never),
      validateSelection: vi.fn(async () => undefined as never),
    };
    const runtime = {
      status: async () => ({
        name: 'whisper.cpp' as const,
        recognitionAvailable: true,
        reason: 'Generated test runtime',
      }),
      session: (model: string, language: 'en', signal: AbortSignal, timed?: boolean) =>
        startRecognizerSession(program, model, language, signal, timed),
    };
    const access = vi.fn(async () => {});
    const transcripts = new RecordingTranscripts(models, runtime as never, {
      access,
      probe: async () => ({ extension: 'wav', duration, audio, video: false }) as never,
      ffmpeg,
      ...(decode ? { decode } : {}),
      tell: (_owner, event) => events.push(event),
    });
    const ended = () =>
      vi.waitFor(() => expect(events.at(-1)?.kind).toBe('ended'), { timeout: 10_000 });
    const begin = (from = 0, target = file, owner = 1) => {
      const id = randomUUID();
      return transcripts.begin(owner, { id, path: target, from }, 'en');
    };
    return { transcripts, events, models, access, ended, begin };
  }

  it('is told stretch by stretch, each line where it was said, and nothing is written', async () => {
    const { events, ended, begin, access } = made();
    const before = await readdir(folder);
    const started = await begin();
    expect(started).toEqual({ id: started.id, duration: 47, language: 'en', model: 'test' });
    await ended();
    expect(access).toHaveBeenCalledWith(file);
    const heard = events.filter((event) => event.kind === 'heard');
    expect(heard).toHaveLength(2);
    // the first stretch ends in the pause after 26 seconds
    expect(heard[0]!.seconds).toBeGreaterThan(26);
    expect(heard[0]!.seconds).toBeLessThan(27);
    expect(heard[0]!.lines).toEqual([
      { start: 500, end: 1500, text: expect.stringMatching(/^utterance 1 of \d+ bytes$/) },
    ]);
    expect(heard[1]!.lines[0]!.start).toBe(Math.round(heard[0]!.seconds * 1000) + 500);
    expect(heard[1]!.seconds).toBeCloseTo(47, 1);
    expect(events.at(-1)).toEqual({ id: started.id, kind: 'ended' });
    expect(await readdir(folder)).toEqual(before);
  });

  it('goes on from where an earlier transcription stopped', async () => {
    const { events, ended, begin } = made();
    await begin(30);
    await ended();
    const [heard] = events;
    expect(heard).toMatchObject({ kind: 'heard', lines: [{ start: 30_500, end: 31_500 }] });
    expect(heard!.kind === 'heard' && heard!.seconds).toBeCloseTo(47, 1);
    await expect(begin(47)).rejects.toThrow('This recording is transcribed to its end.');
  });

  it('says when a recording is longer than what it reads', async () => {
    const asked: number[] = [];
    const { events, ended, begin } = made('ok', {
      duration: recordingLimits.seconds + 60,
      async *decode(_ffmpeg, { from, seconds }) {
        asked.push(from, seconds);
        yield Buffer.from(stream(speech(5)));
      },
    });
    await begin(recordingLimits.seconds - 30);
    await ended();
    expect(asked).toEqual([recordingLimits.seconds - 30, 30]);
    expect(events.map((event) => event.kind)).toEqual(['heard', 'ended']);
    expect(events.at(-1)).toMatchObject({ reason: expect.stringContaining('first 6 hours') });
  });

  it('is one at a time, and only its own window stops it', async () => {
    const { transcripts, events, begin } = made('silent');
    const started = await begin();
    await expect(begin()).rejects.toThrow('Another recording is being transcribed.');
    await expect(begin(0, file, 2)).rejects.toThrow('in another window');
    await expect(transcripts.stop(2, started.id)).rejects.toThrow('belongs to another window');
    await transcripts.stop(2);
    await transcripts.stop(1, started.id);
    // the window that stopped it already knows
    expect(events).toEqual([]);
    await begin();
    await transcripts.close();
  });

  it('starts nothing when it is stopped while the model loads', async () => {
    const { transcripts, events, begin } = made('never-ready');
    const starting = begin();
    const refused = expect(starting).rejects.toThrow('The transcription was stopped.');
    await new Promise((resolve) => setTimeout(resolve, 100));
    await transcripts.stop(1);
    await refused;
    expect(events).toEqual([]);
  });

  it('says why it ended early, and keeps what it told', async () => {
    const { events, ended, begin } = made('dies-on-second');
    await begin();
    await ended();
    expect(events.map((event) => event.kind)).toEqual(['heard', 'ended']);
    expect(events.at(-1)).toMatchObject({ reason: expect.stringContaining('stopped') });
  });

  it('refuses a recording without sound, a link and a file that is no recording', async () => {
    await expect(made('ok', { audio: false }).begin()).rejects.toThrow('has no sound');
    const linked = path.join(folder, 'Linked.wav');
    await symlink(file, linked);
    await expect(made().begin(0, linked)).rejects.toThrow();
    const text = path.join(folder, 'Notes.wav');
    await writeFile(text, 'not a recording');
    const broken = made();
    await broken.begin(0, text);
    await broken.ended();
    expect(broken.events).toEqual([
      expect.objectContaining({ kind: 'ended', reason: expect.stringContaining('sound') }),
    ]);
  });
});
