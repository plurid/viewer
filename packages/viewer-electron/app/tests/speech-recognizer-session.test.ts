/**
 * The recognizer helper kept running for a live session: its model is loaded once, utterances are
 * answered in order, and it never outlives the session.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  sessionUtteranceSeconds,
  startRecognizerSession,
} from '../src/desktop/speech/recognizer-session';
import type { RecognizerSession } from '../src/desktop/speech/recognizer-session';
import { SpeechRuntime } from '../src/desktop/speech/runtime';
import { speechRuntimeName } from '../src/desktop/speech/runtime-manifest';
import { temporaryRoot } from '../tools/temporary';
import { fakeSpeechHelper } from './support/fake-speech-helper';
import { room, stream, tone } from './support/live-signals';
import { holds, placePinned } from './support/real-corpus';
import { speechTestModel } from './support/speech-test-model';

let program: { helper: string; library: string };
beforeAll(async () => {
  program = await fakeSpeechHelper(await temporaryRoot('viewer-speech-helper-'));
});
const start = (mode: string, signal = new AbortController().signal) =>
  startRecognizerSession(program, `/generated/${mode}.bin`, 'en', signal);
const second = stream(tone(1));
const stopped = 'Local transcription stopped. Start the live transcript again.';
/** Settles once the helper has gone, or fails the test when it stays. */
const gone = (session: RecognizerSession) =>
  Promise.race([
    session.closed,
    new Promise((_resolve, reject) =>
      setTimeout(() => reject(new Error('The helper is still running.')), 5000),
    ),
  ]);

describe('a recognizer session', () => {
  it('answers utterances in order, from one helper', async () => {
    const session = await start('ok');
    expect(await session.recognize(second)).toEqual({
      text: 'utterance 1 of 32000 bytes',
      language: 'en',
      milliseconds: expect.any(Number),
    });
    expect((await session.recognize(stream(tone(2)))).text).toBe('utterance 2 of 64000 bytes');
    session.close();
    await gone(session);
  });

  it('does not run audio too quiet to hold speech', async () => {
    const session = await start('ok');
    expect(await session.recognize(stream(room(1)))).toEqual({
      text: '',
      language: 'en',
      milliseconds: 0,
    });
    // the helper was not asked: its count starts with the next utterance
    expect((await session.recognize(second)).text).toBe('utterance 1 of 32000 bytes');
    session.close();
    await gone(session);
  });

  it('takes one utterance at a time, of a tenth of a second to thirty', async () => {
    const session = await start('slow');
    const first = session.recognize(second);
    await expect(session.recognize(second)).rejects.toThrow(
      'The recognizer is still reading the utterance before this one.',
    );
    expect((await first).text).toBe('utterance 1 of 32000 bytes');
    const bounds = `An utterance is between 0.1 and ${sessionUtteranceSeconds} seconds of audio.`;
    await expect(session.recognize(new Uint8Array(3198))).rejects.toThrow(bounds);
    await expect(session.recognize(new Uint8Array(3201))).rejects.toThrow(bounds);
    await expect(
      session.recognize(new Uint8Array(16000 * 2 * sessionUtteranceSeconds + 2)),
    ).rejects.toThrow(bounds);
    // a refusal is not a failure of the session
    expect((await session.recognize(second)).text).toBe('utterance 2 of 32000 bytes');
    session.close();
    await gone(session);
  });

  it('ends its helper on close, and gives up what it was reading', async () => {
    const session = await start('silent');
    const reading = session.recognize(second);
    session.close();
    await expect(reading).rejects.toThrow(stopped);
    await gone(session);
    await expect(session.recognize(second)).rejects.toThrow(stopped);
  });

  it('ends its helper when its signal does', async () => {
    const controller = new AbortController();
    const session = await start('silent', controller.signal);
    const reading = session.recognize(second);
    controller.abort(new Error('The window closed.'));
    await expect(reading).rejects.toThrow('The window closed.');
    await gone(session);
  });

  it('is not started for a signal that already ended', async () => {
    const controller = new AbortController();
    controller.abort(new Error('Canceled before it began.'));
    await expect(start('ok', controller.signal)).rejects.toThrow('Canceled before it began.');
  });

  it('can be canceled while the model loads', async () => {
    const controller = new AbortController();
    const loading = start('never-ready', controller.signal);
    setTimeout(() => controller.abort(new Error('Canceled while loading.')), 100);
    await expect(loading).rejects.toThrow('Canceled while loading.');
  });

  it('says the model could not be loaded when the helper leaves before it is', async () => {
    await expect(start('dies-loading')).rejects.toThrow(
      'The speech model could not be loaded. Choose it again in Settings → Speech.',
    );
  });

  it('fails what it was reading, and what is asked after, when the helper goes away', async () => {
    const session = await start('dies-on-second');
    expect((await session.recognize(second)).text).toBe('utterance 1 of 32000 bytes');
    await expect(session.recognize(second)).rejects.toThrow(stopped);
    await gone(session);
    await expect(session.recognize(second)).rejects.toThrow(stopped);
  });

  it('ends a helper that answers with something else, or with too much', async () => {
    const garbage = await start('garbage');
    await expect(garbage.recognize(second)).rejects.toThrow(
      'The speech engine returned an invalid response.',
    );
    await gone(garbage);
    const long = await start('long-line');
    await expect(long.recognize(second)).rejects.toThrow(
      'The speech engine response exceeded its limit.',
    );
    await gone(long);
  });

  it('reads on while the engine writes its own notes', async () => {
    const session = await start('chatty');
    expect((await session.recognize(second)).text).toBe('utterance 1 of 32000 bytes');
    session.close();
    await gone(session);
  });
});

/**
 * The real helper, with the pinned test model that `pnpm test:samples` fetches: it loads and runs,
 * and hears nothing. `VIEWER_TEST_SPEECH_MODEL` names another Whisper model file to run with.
 */
const chosen = process.env.VIEWER_TEST_SPEECH_MODEL;
const assets = path.join(import.meta.dirname, '..', 'assets', speechRuntimeName());
const real =
  process.platform === 'darwin' &&
  existsSync(assets) &&
  (chosen ? existsSync(chosen) : holds(speechTestModel));
describe.runIf(real)('the bundled recognizer helper', () => {
  let model: string;
  beforeAll(async () => {
    if (chosen) {
      model = chosen;
      return;
    }
    model = path.join(await temporaryRoot('viewer-speech-model-'), 'for-tests-ggml-tiny.bin');
    await placePinned(speechTestModel, model);
  });

  it('loads a model once and answers each utterance of a session', async () => {
    const runtime = new SpeechRuntime(assets);
    const session = await runtime.session(model, 'auto', new AbortController().signal);
    for (const seconds of [1, 2, 25]) {
      const heard = await session.recognize(stream(tone(seconds)));
      expect(heard).toEqual({
        text: expect.any(String),
        language: expect.stringMatching(/^[a-z]{2,3}$/),
        milliseconds: expect.any(Number),
      });
    }
    session.close();
    await gone(session);
  }, 120000);

  it('still answers one recording, as dictation asks', async () => {
    const runtime = new SpeechRuntime(assets);
    const heard = await runtime.transcribe(
      model,
      'test',
      stream(tone(1)),
      'auto',
      new AbortController().signal,
    );
    expect(heard).toMatchObject({ model: 'test', seconds: 1 });
  }, 120000);
});
