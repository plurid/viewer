/**
 * A live transcript on the desktop side: audio in, transcript entries out, and the microphone
 * rule that goes with a session that listens while it recognizes.
 */
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { backlogLimits } from '../src/domain/live-input/backlog';
import { transcriptLimits } from '../src/domain/live-input/transcript';
import type { TranscriptEntry, TranscriptLimits } from '../src/domain/live-input/transcript';
import { liveChunkBytes } from '../src/domain/speech/live';
import type { SpeechLiveEvent } from '../src/domain/speech/live';
import type { SpeechModelsSnapshot, SpeechSetup } from '../src/domain/speech/models';
import { speechRequestSchema } from '../src/domain/speech/recognition';
import type { SpeechSessionEvent, SpeechStatus } from '../src/domain/speech/recognition';
import { LiveTranscript, liveTranscriptFull } from '../src/desktop/speech/live-transcript';
import type { RecognizerSession } from '../src/desktop/speech/recognizer-session';
import { Speech } from '../src/desktop/speech/service';
import { temporaryRoot } from '../tools/temporary';
import { room, speech, stream } from './support/live-signals';

function deferred<Type>() {
  let resolve!: (value: Type) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<Type>((done, failed) => {
    resolve = done;
    reject = failed;
  });
  return { promise, resolve, reject };
}
/** Lets what is already settled run: the session's steps between two awaits. */
const settle = async () => {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
};

/** A recognizer that answers `utterance N`, or what a test queued for the next utterance. */
function recognizer() {
  const heard: number[] = [];
  const queued: (string | Promise<string>)[] = [];
  const gone = deferred<void>();
  const session = {
    recognize: vi.fn(async (pcm: Uint8Array) => {
      heard.push(pcm.byteLength);
      const text = await (queued.shift() ?? `utterance ${heard.length}`);
      return { text, language: 'en', milliseconds: 1 };
    }),
    close: vi.fn(() => gone.resolve()),
    closed: gone.promise,
  } satisfies RecognizerSession;
  return { session, heard, queued, gone };
}
/** One stretch of speech and the quiet that ends it. */
const said = (seconds: number) => stream(speech(seconds), room(1));
/** A fifth of a second: what a capture sends at a time. */
const piece = 6400;
/** Audio as it arrives from a capture: in pieces, with the session's steps running between. */
async function hear(live: LiveTranscript, audio: Uint8Array): Promise<void> {
  for (let offset = 0; offset < audio.byteLength; offset += piece) {
    live.push(audio.subarray(offset, offset + piece));
    await settle();
  }
}

function transcript(limits?: TranscriptLimits) {
  const made = recognizer();
  const events: SpeechLiveEvent[] = [];
  const live = new LiveTranscript('live-1', made.session, (event) => events.push(event), limits);
  const lines = () =>
    events.flatMap((event) =>
      event.kind === 'line'
        ? [
            {
              ...event.line,
              start: Number(event.line.start.toFixed(1)),
              end: Number(event.line.end.toFixed(1)),
            },
          ]
        : [],
    );
  const kinds = () => events.map((event) => event.kind);
  return { ...made, live, events, lines, kinds };
}

describe('a live transcript', () => {
  it('tells a line for each utterance, with the audio time it was said at', async () => {
    const { live, events, heard } = transcript();
    await hear(live, said(2));
    await hear(live, said(3));
    const told = events.flatMap((event) => (event.kind === 'line' ? [event.line] : []));
    expect(told.map(({ start: _start, end: _end, ...rest }) => rest)).toEqual([
      { kind: 'line', text: 'utterance 1', language: 'en', continues: false },
      { kind: 'line', text: 'utterance 2', language: 'en', continues: false },
    ]);
    // the first begins with the stream; the second a lookback before its speech, at 3 s
    expect(told[0]!.start).toBe(0);
    expect(told[0]!.end).toBeCloseTo(2.6, 1);
    expect(told[1]!.start).toBeCloseTo(2.65, 1);
    expect(told[1]!.end).toBeCloseTo(6.6, 1);
    expect(heard).toHaveLength(2);
  });

  it('takes audio in pieces of any size', async () => {
    const { live, lines } = transcript();
    const audio = said(2);
    for (let offset = 0; offset < audio.byteLength; offset += 6398) {
      live.push(audio.subarray(offset, offset + 6398));
    }
    await settle();
    expect(lines().map((line) => line.text)).toEqual(['utterance 1']);
  });

  it('marks a line that continues an utterance cut at the length limit', async () => {
    const { live, lines } = transcript();
    await hear(live, said(10));
    expect(lines().map((line) => [line.text, line.continues])).toEqual([
      ['utterance 1', false],
      ['utterance 2', true],
    ]);
  });

  it('tells nothing for audio the recognizer found blank, and joins nothing across it', async () => {
    const { live, lines, queued } = transcript();
    queued.push('first half', ' [BLANK_AUDIO] ', 'after the blank');
    await hear(live, said(10));
    await hear(live, said(10));
    // the second cut utterance was blank: the third does not continue the first
    expect(lines().map((line) => [line.text, line.continues])).toEqual([
      ['first half', false],
      ['after the blank', false],
      ['utterance 4', true],
    ]);
  });

  it('recognizes one utterance at a time and says how far behind it is', async () => {
    const { live, events, queued, session } = transcript();
    const first = deferred<string>();
    queued.push(first.promise);
    live.push(said(2));
    await settle();
    expect(session.recognize).toHaveBeenCalledTimes(1);
    expect(events.at(-1)).toEqual({
      id: 'live-1',
      kind: 'state',
      state: { recognizing: true, waitingSeconds: 0, behind: false, skippedSeconds: 0 },
    });
    // speech goes on while the first utterance is read: it waits, joined
    for (let index = 0; index < 4; index++) live.push(said(3));
    await settle();
    expect(session.recognize).toHaveBeenCalledTimes(1);
    first.resolve('first');
    await settle();
    const states = events.flatMap((event) => (event.kind === 'state' ? [event.state] : []));
    expect(states.some((state) => state.behind && state.waitingSeconds > 10)).toBe(false);
    expect(states.at(-1)).toEqual({
      recognizing: false,
      waitingSeconds: 0,
      behind: false,
      skippedSeconds: 0,
    });
    // the four that waited were read as one
    expect(session.recognize).toHaveBeenCalledTimes(2);
  });

  it('skips the oldest speech past the held limit and tells the gap', async () => {
    const { live, events, queued, lines } = transcript();
    const first = deferred<string>();
    queued.push(first.promise);
    live.push(said(2));
    await settle();
    // far more speech than may wait, while the recognizer is stuck on the first utterance
    const waiting = Math.ceil((backlogLimits.heldSeconds * 2) / 8);
    for (let index = 0; index < waiting; index++) live.push(said(7));
    await settle();
    const state = events.findLast((event) => event.kind === 'state');
    first.resolve('first');
    await settle();
    const gaps = events.flatMap((event) => (event.kind === 'gap' ? [event.gap] : []));
    expect(gaps.length).toBeGreaterThan(0);
    expect(gaps[0]!.start).toBeGreaterThan(2);
    for (const gap of gaps) expect(gap.end).toBeGreaterThan(gap.start);
    const behind = events.flatMap((event) => (event.kind === 'state' ? [event.state] : []));
    expect(behind.some((item) => item.behind)).toBe(true);
    expect(behind.at(-1)!.skippedSeconds).toBeGreaterThan(0);
    expect(state).toBeTruthy();
    // what follows a gap starts a new sentence
    const after = lines().find((line) => line.start > gaps.at(-1)!.end);
    expect(after?.continues).toBe(false);
  });

  it('does not join a line to a cut utterance that was blank', async () => {
    const { live, lines, queued } = transcript();
    queued.push('[BLANK_AUDIO]', 'after the blank');
    await hear(live, said(10));
    expect(lines().map((line) => [line.text, line.continues])).toEqual([
      ['after the blank', false],
    ]);
  });

  it('tells skipped speech after the line it follows, and joins nothing across it', async () => {
    const { live, events, queued } = transcript();
    const first = deferred<string>();
    queued.push(first.promise);
    // ten seconds without a pause: cut at the length limit, so its second part would continue it
    await hear(live, said(10));
    expect(events.some((event) => event.kind === 'line' || event.kind === 'gap')).toBe(false);
    // far more speech than may wait, while the recognizer is still on the first part
    const waiting = Math.ceil((backlogLimits.heldSeconds * 2) / 8);
    for (let index = 0; index < waiting; index++) await hear(live, said(7));
    // what was skipped is known, and is not told before the line that came before it
    expect(events.some((event) => event.kind === 'gap')).toBe(false);
    first.resolve('first part');
    await settle();
    const told = events.flatMap((event): TranscriptEntry[] =>
      event.kind === 'line' ? [event.line] : event.kind === 'gap' ? [event.gap] : [],
    );
    expect(told[0]).toMatchObject({ kind: 'line', text: 'first part' });
    expect(told[1]!.kind).toBe('gap');
    for (let index = 1; index < told.length; index++) {
      expect(told[index]!.start, String(index)).toBeGreaterThanOrEqual(told[index - 1]!.start);
    }
    const after = told.find((entry) => entry.kind === 'line' && entry.text !== 'first part');
    expect(after).toMatchObject({ kind: 'line', continues: false });
  });

  it('leaves out a sound too short to recognize when the person stops', async () => {
    const { live, events, session } = transcript();
    await hear(live, stream(room(1)));
    // speech that began a twentieth of a second before Stop
    live.push(stream(speech(0.05)));
    await live.finish();
    expect(session.recognize).not.toHaveBeenCalled();
    expect(events.at(-1)).toEqual({ id: 'live-1', kind: 'ended' });
  });

  it('takes nothing after it ended, however much comes', async () => {
    const { live, events, session } = transcript();
    live.end();
    const told = events.length;
    for (let index = 0; index < 30; index++) live.push(said(7));
    await settle();
    expect(events).toHaveLength(told);
    expect(session.recognize).not.toHaveBeenCalled();
  });

  it('ends when it holds as many entries as a transcript may', async () => {
    const { live, events, lines } = transcript({ ...transcriptLimits, entries: 2 });
    for (let index = 0; index < 3; index++) await hear(live, said(2));
    expect(lines().map((line) => line.text)).toEqual(['utterance 1', 'utterance 2']);
    expect(events.at(-1)).toEqual({ id: 'live-1', kind: 'ended', reason: liveTranscriptFull });
  });

  it('on finish recognizes the utterance under way and what waits, then ends once', async () => {
    const { live, lines, kinds, session, queued } = transcript();
    const first = deferred<string>();
    queued.push(first.promise);
    live.push(said(2));
    // still speaking when the person stops: no quiet has ended this utterance
    live.push(stream(speech(3)));
    const finishing = live.finish();
    await settle();
    expect(live.ended).toBe(false);
    first.resolve('first');
    await finishing;
    expect(lines().map((line) => line.text)).toEqual(['first', 'utterance 2']);
    expect(kinds().at(-1)).toBe('ended');
    expect(kinds().filter((kind) => kind === 'ended')).toHaveLength(1);
    expect(session.close).toHaveBeenCalledTimes(1);
    expect(live.ended).toBe(true);
    // audio after the end is not taken
    live.push(said(2));
    await live.finish();
    await settle();
    expect(session.recognize).toHaveBeenCalledTimes(2);
    expect(kinds().filter((kind) => kind === 'ended')).toHaveLength(1);
  });

  it('on end lets go of what waits, and tells nothing that arrives late', async () => {
    const { live, events, queued, session } = transcript();
    const first = deferred<string>();
    queued.push(first.promise);
    live.push(said(2));
    live.push(said(2));
    await settle();
    live.end();
    expect(events.at(-1)).toEqual({ id: 'live-1', kind: 'ended' });
    first.resolve('too late');
    await settle();
    expect(events.at(-1)).toEqual({ id: 'live-1', kind: 'ended' });
    expect(events.some((event) => event.kind === 'line')).toBe(false);
    expect(session.recognize).toHaveBeenCalledTimes(1);
    expect(session.close).toHaveBeenCalledTimes(1);
  });

  it('ends with the reason when the recognizer fails', async () => {
    const { live, events, session } = transcript();
    session.recognize.mockRejectedValueOnce(new Error('Local transcription took too long.'));
    live.push(said(2));
    live.push(said(2));
    await settle();
    expect(events.at(-1)).toEqual({
      id: 'live-1',
      kind: 'ended',
      reason: 'Local transcription took too long.',
    });
    expect(session.recognize).toHaveBeenCalledTimes(1);
  });

  it('ends by itself when the transcript is full', async () => {
    const { live, events, queued, lines } = transcript();
    const long = 'word '.repeat(9600).trim();
    const fits = Math.floor(transcriptLimits.characters / long.length);
    for (let index = 0; index <= fits; index++) queued.push(long);
    for (let index = 0; index <= fits; index++) {
      live.push(said(2));
      await settle();
    }
    expect(lines()).toHaveLength(fits);
    expect(events.at(-1)).toEqual({ id: 'live-1', kind: 'ended', reason: liveTranscriptFull });
  });
});

const runtimeStatus = {
  name: 'whisper.cpp' as const,
  recognitionAvailable: true,
  reason: 'Generated test runtime',
};
const snapshot: SpeechModelsSnapshot = {
  selected: 'test',
  runtime: runtimeStatus,
  models: [],
  records: [],
};
const services: Speech[] = [];
afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.close()));
});
async function fixture(options: { live?: boolean } = {}) {
  const root = await temporaryRoot('viewer-live-transcript-');
  const live: { owner: number; event: SpeechLiveEvent }[] = [];
  const state = { microphone: 'granted' as SpeechStatus['microphone'], human: true };
  const ports = {
    settings: (owner: number) => owner === 2,
    human: (owner: number) => owner > 0 && state.human,
    foreground: () => true,
    microphone: () => state.microphone,
    requestMicrophone: vi.fn(async () => true),
    chooseModel: vi.fn(async (): Promise<string | undefined> => undefined),
    event: (_owner: number, _event: SpeechSessionEvent) => {},
    // the bridge gives this port only where live transcripts are turned on
    ...(options.live === false
      ? {}
      : {
          live: (owner: number, event: SpeechLiveEvent) => {
            live.push({ owner, event });
          },
        }),
    changed: vi.fn(),
  };
  const models = {
    status: vi.fn(async () => snapshot),
    describe: vi.fn(async () => 'Ready'),
    request: vi.fn(async (_setup: SpeechSetup, _id: string) => snapshot),
    cancel: vi.fn(),
    selectedFile: vi.fn(async () => ({
      file: '/generated/weights.bin',
      model: 'test',
      recordID: 'record',
    })),
    validateSelection: vi.fn(async () => {}),
  };
  const made = recognizer();
  const signals: AbortSignal[] = [];
  const runtime = {
    status: vi.fn(async () => runtimeStatus),
    transcribe: vi.fn(async () => ({
      text: 'Open Documents',
      language: 'en',
      model: 'test',
      seconds: 1,
      milliseconds: 10,
    })),
    session: vi.fn(async (_file: string, _language: string, signal: AbortSignal) => {
      signals.push(signal);
      return made.session as RecognizerSession;
    }),
  };
  const speechService = new Speech(root, models, runtime, ports);
  services.push(speechService);
  const kinds = () => live.map((item) => item.event.kind);
  /** Sends audio as a window does: a fifth of a second in each request. */
  const send = async (id: string, audio: Uint8Array, owner = 1) => {
    for (let offset = 0; offset < audio.byteLength; offset += piece) {
      await speechService.request(
        { kind: 'live-audio', id, pcm: audio.slice(offset, offset + piece) },
        owner,
      );
      await settle();
    }
  };
  const texts = () =>
    live.flatMap((item) => (item.event.kind === 'line' ? [item.event.line.text] : []));
  return {
    root,
    speech: speechService,
    models,
    runtime,
    ports,
    live,
    state,
    signals,
    kinds,
    texts,
    send,
    ...made,
  };
}

describe('a live transcript’s session', () => {
  it('loads the selected model once and lets its window capture until it ends', async () => {
    const f = await fixture();
    const id = randomUUID();
    expect(await f.speech.request({ kind: 'live-begin', id }, 1)).toEqual({
      id,
      microphone: '',
      language: 'auto',
      model: 'test',
    });
    expect(f.ports.requestMicrophone).toHaveBeenCalledTimes(1);
    expect(f.runtime.session).toHaveBeenCalledTimes(1);
    expect(f.runtime.session.mock.calls[0]!.slice(0, 2)).toEqual([
      '/generated/weights.bin',
      'auto',
    ]);
    expect(f.models.validateSelection).toHaveBeenCalledWith('record');
    expect(f.speech.allowsMicrophone(1)).toBe(true);
    expect(f.speech.allowsMicrophone(3)).toBe(false);
    // a recording ends when its window is left; this is not one
    expect(f.speech.dictating(1)).toBe(false);
    // what a window does when it loses focus ends a recording, and leaves a live transcript
    f.speech.stopRecording(1);
    expect(f.speech.allowsMicrophone(1)).toBe(true);
    expect(f.kinds()).not.toContain('ended');
    expect(f.speech.recording).toBe(true);
  });

  it('keeps the microphone while it recognizes, and tells its own window what was said', async () => {
    const f = await fixture();
    const id = randomUUID();
    await f.speech.request({ kind: 'live-begin', id }, 1);
    const first = deferred<string>();
    f.queued.push(first.promise);
    expect(await f.speech.request({ kind: 'live-audio', id, pcm: said(0.9) }, 1)).toBeNull();
    await f.send(id, said(2));
    await f.send(id, said(2));
    expect(f.session.recognize).toHaveBeenCalledTimes(1);
    expect(f.speech.allowsMicrophone(1)).toBe(true);
    first.resolve('good morning');
    await settle();
    expect(f.texts()[0]).toBe('good morning');
    expect(f.live.every((item) => item.owner === 1 && item.event.id === id)).toBe(true);
    // nothing of the audio or the transcript is written
    expect(await readdir(f.root)).toEqual([]);
  });

  it('takes audio only from its own window, under its own id, while it listens', async () => {
    const f = await fixture();
    const id = randomUUID();
    await f.speech.request({ kind: 'live-begin', id }, 1);
    const refusal = 'This live transcript has ended or belongs to another window.';
    await expect(f.speech.request({ kind: 'live-audio', id, pcm: said(1) }, 3)).rejects.toThrow(
      refusal,
    );
    await expect(
      f.speech.request({ kind: 'live-audio', id: randomUUID(), pcm: said(1) }, 1),
    ).rejects.toThrow(refusal);
    await expect(f.speech.request({ kind: 'live-stop', id }, 3)).rejects.toThrow(
      'This live transcript belongs to another window.',
    );
    await expect(f.speech.request({ kind: 'live-cancel', id }, 3)).rejects.toThrow(
      'This live transcript belongs to another window.',
    );
    expect(f.speech.allowsMicrophone(1)).toBe(true);
    expect(f.session.recognize).not.toHaveBeenCalled();
  });

  it('on Stop lets the microphone go at once and still recognizes what was heard', async () => {
    const f = await fixture();
    const id = randomUUID();
    await f.speech.request({ kind: 'live-begin', id }, 1);
    const first = deferred<string>();
    f.queued.push(first.promise);
    await f.send(id, said(2));
    await f.send(id, stream(speech(2)));
    const stopping = f.speech.request({ kind: 'live-stop', id }, 1);
    await settle();
    expect(f.speech.allowsMicrophone(1)).toBe(false);
    await expect(f.speech.request({ kind: 'live-audio', id, pcm: said(1) }, 1)).rejects.toThrow(
      'This live transcript has ended or belongs to another window.',
    );
    first.resolve('one');
    expect(await stopping).toBeNull();
    expect(f.texts()).toEqual(['one', 'utterance 2']);
    expect(f.live.at(-1)!.event).toEqual({ id, kind: 'ended' });
    expect(f.speech.recording).toBe(false);
    expect(f.session.close).toHaveBeenCalledTimes(1);
    // stopping what already ended is nothing
    expect(await f.speech.request({ kind: 'live-stop', id }, 1)).toBeNull();
    expect(await f.speech.request({ kind: 'live-cancel', id }, 1)).toBeNull();
    expect(f.kinds().filter((kind) => kind === 'ended')).toHaveLength(1);
  });

  it('on Cancel ends at once and stops the helper', async () => {
    const f = await fixture();
    const id = randomUUID();
    await f.speech.request({ kind: 'live-begin', id }, 1);
    f.queued.push(new Promise<string>(() => {}));
    await f.send(id, said(2));
    expect(f.session.recognize).toHaveBeenCalledTimes(1);
    expect(await f.speech.request({ kind: 'live-cancel', id }, 1)).toBeNull();
    expect(f.live.at(-1)!.event).toEqual({ id, kind: 'ended' });
    expect(f.session.close).toHaveBeenCalledTimes(1);
    expect(f.signals[0]!.aborted).toBe(true);
    expect(f.speech.allowsMicrophone(1)).toBe(false);
    expect(f.speech.recording).toBe(false);
  });

  it('ends with its window, and with Viewer', async () => {
    const f = await fixture();
    const id = randomUUID();
    await f.speech.request({ kind: 'live-begin', id }, 1);
    f.speech.stopOwner(3);
    expect(f.speech.recording).toBe(true);
    f.speech.stopOwner(1);
    expect(f.live.at(-1)!.event).toEqual({ id, kind: 'ended' });
    expect(f.session.close).toHaveBeenCalledTimes(1);
    expect(f.speech.recording).toBe(false);

    const again = await fixture();
    const next = randomUUID();
    await again.speech.request({ kind: 'live-begin', id: next }, 1);
    await again.speech.close();
    expect(again.session.close).toHaveBeenCalledTimes(1);
    expect(again.signals[0]!.aborted).toBe(true);
  });

  it('ends with the reason when its helper goes away', async () => {
    const f = await fixture();
    const id = randomUUID();
    await f.speech.request({ kind: 'live-begin', id }, 1);
    f.gone.resolve();
    await settle();
    expect(f.live.at(-1)!.event).toEqual({
      id,
      kind: 'ended',
      reason: 'Local transcription stopped. Start the live transcript again.',
    });
    expect(f.speech.recording).toBe(false);
    expect(f.speech.allowsMicrophone(1)).toBe(false);
  });

  it('is the only capture: no recording beside it, and no second transcript', async () => {
    const f = await fixture();
    const id = randomUUID();
    await f.speech.request({ kind: 'live-begin', id }, 1);
    await expect(f.speech.request({ kind: 'begin', id: randomUUID() }, 1)).rejects.toThrow(
      'Stop the live transcript first.',
    );
    await expect(f.speech.request({ kind: 'live-begin', id: randomUUID() }, 1)).rejects.toThrow(
      'A live transcript is already running in this window.',
    );
    await expect(f.speech.request({ kind: 'live-begin', id: randomUUID() }, 3)).rejects.toThrow(
      'A live transcript is running in another window. Stop it first.',
    );
    await f.speech.request({ kind: 'live-cancel', id }, 1);

    const recording = randomUUID();
    await f.speech.request({ kind: 'begin', id: recording }, 1);
    await expect(f.speech.request({ kind: 'live-begin', id: randomUUID() }, 1)).rejects.toThrow(
      'Finish or cancel the current recording first.',
    );
    expect(f.runtime.session).toHaveBeenCalledTimes(1);
  });

  it('does not start without the microphone, a model, the engine or the person', async () => {
    const denied = await fixture();
    denied.ports.requestMicrophone.mockResolvedValue(false);
    await expect(
      denied.speech.request({ kind: 'live-begin', id: randomUUID() }, 1),
    ).rejects.toThrow(
      'Microphone access is denied. Allow Viewer in System Settings → Privacy & Security → Microphone, then try again.',
    );
    expect(denied.runtime.session).not.toHaveBeenCalled();
    expect(denied.speech.recording).toBe(false);

    const unset = await fixture();
    unset.models.selectedFile.mockRejectedValue(
      new Error('Choose an installed speech model in Settings → Speech.'),
    );
    await expect(unset.speech.request({ kind: 'live-begin', id: randomUUID() }, 1)).rejects.toThrow(
      'Choose an installed speech model in Settings → Speech.',
    );
    // the person is not asked for the microphone when there is nothing to recognize with
    expect(unset.ports.requestMicrophone).not.toHaveBeenCalled();

    const missing = await fixture();
    missing.runtime.status.mockResolvedValue({
      ...runtimeStatus,
      recognitionAvailable: false,
      reason: 'The local speech engine is missing.',
    });
    await expect(
      missing.speech.request({ kind: 'live-begin', id: randomUUID() }, 1),
    ).rejects.toThrow('The local speech engine is missing.');
    expect(missing.ports.requestMicrophone).not.toHaveBeenCalled();

    const driven = await fixture();
    driven.state.human = false;
    await expect(
      driven.speech.request({ kind: 'live-begin', id: randomUUID() }, 1),
    ).rejects.toThrow('Speech input is available only to the person in a trusted Viewer window.');
    expect(driven.runtime.session).not.toHaveBeenCalled();
  });

  it('refuses where live transcripts are not turned on', async () => {
    const f = await fixture({ live: false });
    await expect(f.speech.request({ kind: 'live-begin', id: randomUUID() }, 1)).rejects.toThrow(
      'This build of Viewer can’t transcribe live audio.',
    );
    expect(f.runtime.session).not.toHaveBeenCalled();
    expect(f.ports.requestMicrophone).not.toHaveBeenCalled();
    expect(f.speech.allowsMicrophone(1)).toBe(false);
    expect(f.speech.recording).toBe(false);
  });

  it('does not start for a window an agent began to drive while the model loaded', async () => {
    const f = await fixture();
    const loading = deferred<RecognizerSession>();
    f.runtime.session.mockImplementationOnce(async (_file, _language, signal) => {
      f.signals.push(signal);
      return loading.promise;
    });
    const beginning = f.speech.request({ kind: 'live-begin', id: randomUUID() }, 1);
    const outcome = beginning.then(
      () => 'began',
      (error: Error) => error.message,
    );
    await vi.waitFor(() => expect(f.runtime.session).toHaveBeenCalledTimes(1));
    f.state.human = false;
    loading.resolve(f.session);
    expect(await outcome).toBe('The live transcript was canceled.');
    expect(f.session.close).toHaveBeenCalledTimes(1);
    expect(f.speech.recording).toBe(false);
    f.state.human = true;
    expect(f.speech.allowsMicrophone(1)).toBe(false);
  });

  it('stops listening to a window an agent starts to drive', async () => {
    const f = await fixture();
    const id = randomUUID();
    await f.speech.request({ kind: 'live-begin', id }, 1);
    f.state.human = false;
    expect(f.speech.allowsMicrophone(1)).toBe(false);
    await expect(f.speech.request({ kind: 'live-audio', id, pcm: said(1) }, 1)).rejects.toThrow(
      'Speech input is available only to the person in a trusted Viewer window.',
    );
    expect(f.session.recognize).not.toHaveBeenCalled();
  });

  it('can be canceled while its model loads, and closes a helper that arrives late', async () => {
    const f = await fixture();
    const id = randomUUID();
    const loading = deferred<RecognizerSession>();
    f.runtime.session.mockImplementationOnce(async (_file, _language, signal) => {
      f.signals.push(signal);
      return loading.promise;
    });
    const beginning = f.speech.request({ kind: 'live-begin', id }, 1);
    // an early look at the outcome, so a refusal is never left unheard
    const outcome = beginning.then(
      () => 'began',
      (error: Error) => error.name,
    );
    await vi.waitFor(() => expect(f.runtime.session).toHaveBeenCalledTimes(1));
    expect(f.speech.allowsMicrophone(1)).toBe(false);
    await f.speech.request({ kind: 'live-cancel', id }, 1);
    expect(f.signals[0]!.aborted).toBe(true);
    expect(f.speech.recording).toBe(false);
    loading.resolve(f.session);
    expect(await outcome).toBe('AbortError');
    expect(f.session.close).toHaveBeenCalledTimes(1);
    expect(f.speech.recording).toBe(false);
    expect(f.live).toEqual([]);
  });

  it('refuses a model that changed while it was being loaded', async () => {
    const f = await fixture();
    f.models.validateSelection.mockRejectedValue(
      new Error('The speech model changed during transcription. Verify or import it again.'),
    );
    await expect(f.speech.request({ kind: 'live-begin', id: randomUUID() }, 1)).rejects.toThrow(
      'The speech model changed during transcription. Verify or import it again.',
    );
    expect(f.session.close).toHaveBeenCalledTimes(1);
    expect(f.speech.recording).toBe(false);
  });

  it('bounds what a window may send', () => {
    const id = randomUUID();
    const audio = (bytes: number) =>
      speechRequestSchema.safeParse({ kind: 'live-audio', id, pcm: new Uint8Array(bytes) }).success;
    expect(audio(2)).toBe(true);
    expect(audio(liveChunkBytes)).toBe(true);
    expect(audio(0)).toBe(false);
    expect(audio(3)).toBe(false);
    expect(audio(liveChunkBytes + 2)).toBe(false);
    for (const kind of ['live-begin', 'live-stop', 'live-cancel']) {
      expect(speechRequestSchema.safeParse({ kind, id }).success, kind).toBe(true);
      expect(speechRequestSchema.safeParse({ kind, id: 'mine' }).success, kind).toBe(false);
      expect(speechRequestSchema.safeParse({ kind, id, extra: 1 }).success, kind).toBe(false);
    }
  });
});
