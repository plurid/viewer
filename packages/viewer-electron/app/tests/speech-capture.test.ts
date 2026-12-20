// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { captureLive } from '../src/renderer/live-input/capture';
import { captureAudio } from '../src/renderer/speech/capture';

vi.mock('../src/renderer/speech/capture.worklet?worker&url', () => ({
  default: '/generated-worklet.js',
}));
const track = { stop: vi.fn(), onended: null as (() => void) | null };
const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
const media = vi.fn(async () => stream);
const close = vi.fn(async () => {}),
  disconnect = vi.fn(),
  module = vi.fn(async () => {});
let port: {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage: (value: unknown) => void;
  close: () => void;
};
/** What the last capture asked of its worklet. */
let nodeOptions: unknown;
beforeEach(() => {
  track.stop.mockClear();
  track.onended = null;
  media.mockReset().mockResolvedValue(stream);
  close.mockClear();
  disconnect.mockClear();
  module.mockReset().mockResolvedValue();
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: media },
    configurable: true,
  });
  vi.stubGlobal(
    'AudioContext',
    class {
      audioWorklet = { addModule: module };
      destination = {};
      createMediaStreamSource() {
        return { connect: vi.fn(), disconnect };
      }
      resume = async () => {};
      close = close;
    },
  );
  vi.stubGlobal(
    'AudioWorkletNode',
    class {
      constructor(_context: unknown, _name: string, made?: { processorOptions?: unknown }) {
        nodeOptions = made?.processorOptions;
      }
      port = (port = {
        onmessage: null,
        postMessage: () => {
          queueMicrotask(() => port.onmessage?.({ data: 'finished' }));
        },
        close: vi.fn(),
      });
      connect = vi.fn();
      disconnect = disconnect;
    },
  );
});
afterEach(() => vi.unstubAllGlobals());
function options() {
  return {
    microphone: '',
    signal: new AbortController().signal,
    progress: vi.fn(),
    failed: vi.fn(),
    limit: vi.fn(),
  };
}
it('stops a stream arriving after cancellation, without creating audio nodes', async () => {
  let ready!: (value: typeof stream) => void;
  media.mockImplementation(
    () =>
      new Promise((resolve) => {
        ready = resolve;
      }),
  );
  const controller = new AbortController();
  const result = captureAudio({ ...options(), signal: controller.signal }).catch(
    (error: Error) => error,
  );
  controller.abort();
  ready(stream);
  expect(await result).toBeInstanceOf(Error);
  expect(track.stop).toHaveBeenCalledOnce();
  expect(module).not.toHaveBeenCalled();
});
it('releases tracks even when AudioContext construction fails', async () => {
  vi.stubGlobal(
    'AudioContext',
    class {
      constructor() {
        throw new Error('Device unavailable');
      }
    },
  );
  await expect(captureAudio(options())).rejects.toThrow('Device unavailable');
  expect(track.stop).toHaveBeenCalledOnce();
});
it('releases tracks and context when the worklet cannot load', async () => {
  module.mockRejectedValueOnce(new Error('Worklet unavailable'));
  await expect(captureAudio(options())).rejects.toThrow('Worklet unavailable');
  expect(track.stop).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});
it('finishes bounded in-memory PCM and releases nodes before returning audio', async () => {
  const config = options(),
    recorder = await captureAudio({ ...config, microphone: 'selected-device' });
  expect(media).toHaveBeenCalledWith(
    expect.objectContaining({
      audio: expect.objectContaining({ deviceId: { exact: 'selected-device' } }),
      video: false,
    }),
  );
  port.onmessage?.({ data: new Uint8Array(6400).fill(12) });
  const result = await recorder.finish();
  expect(result.length).toBe(6400);
  expect(config.progress).toHaveBeenCalledWith(0.2, expect.any(Number));
  expect(track.stop).toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
  expect(disconnect).toHaveBeenCalled();
});
it('stops immediately when a device disconnects or the owning session is cancelled', async () => {
  const config = options();
  await captureAudio(config);
  track.onended?.();
  expect(config.failed).toHaveBeenCalledWith(expect.stringContaining('disconnected'));
  expect(close).toHaveBeenCalledOnce();
  const controller = new AbortController();
  await captureAudio({ ...options(), signal: controller.signal });
  controller.abort();
  expect(close).toHaveBeenCalledTimes(2);
});
it('caps worklet output even while the UI thread does not consume messages', async () => {
  const messages: unknown[] = [];
  interface Processor {
    process(inputs: Float32Array[][]): boolean;
    port: { onmessage: (event: { data: unknown }) => void };
  }
  let ProcessorClass!: new () => Processor;
  vi.stubGlobal('sampleRate', 16000);
  vi.stubGlobal(
    'AudioWorkletProcessor',
    class {
      port = { onmessage: null, postMessage: (value: unknown) => messages.push(value) };
    },
  );
  vi.stubGlobal('registerProcessor', (_name: string, processor: new () => Processor) => {
    ProcessorClass = processor;
  });
  await import('../src/renderer/speech/capture.worklet');
  const processor = new ProcessorClass(),
    input = new Float32Array(128).fill(0.1);
  for (let i = 0; i < 8000; i++) processor.process([[input]]);
  expect(
    messages
      .filter((value): value is Uint8Array => value instanceof Uint8Array)
      .reduce((total, chunk) => total + chunk.length, 0),
  ).toBe(1920000);
  const count = messages.length;
  processor.process([[input]]);
  expect(messages.length).toBe(count);
  processor.port.onmessage({ data: 'finish' });
  expect(messages.at(-1)).toBe('finished');
});
it('runs a live capture past a recording’s longest length', async () => {
  const messages: unknown[] = [];
  interface Processor {
    process(inputs: Float32Array[][]): boolean;
  }
  let ProcessorClass!: new (options: { processorOptions: { live: boolean } }) => Processor;
  vi.stubGlobal('sampleRate', 16000);
  vi.stubGlobal(
    'AudioWorkletProcessor',
    class {
      port = { onmessage: null, postMessage: (value: unknown) => messages.push(value) };
    },
  );
  vi.stubGlobal('registerProcessor', (_name: string, processor: typeof ProcessorClass) => {
    ProcessorClass = processor;
  });
  vi.resetModules();
  await import('../src/renderer/speech/capture.worklet');
  const processor = new ProcessorClass({ processorOptions: { live: true } }),
    input = new Float32Array(128).fill(0.1);
  // 80 seconds: a recording stops at 60
  for (let i = 0; i < 10000; i++) processor.process([[input]]);
  const chunks = messages.filter((value): value is Uint8Array => value instanceof Uint8Array);
  expect(chunks.reduce((total, chunk) => total + chunk.length, 0)).toBe(2560000);
  // each piece is a fifth of a second, well under what one request may carry
  expect(Math.max(...chunks.map((chunk) => chunk.length))).toBeLessThanOrEqual(6400 + 256);
});
function liveOptions() {
  return {
    microphone: '',
    signal: new AbortController().signal,
    chunk: vi.fn(),
    failed: vi.fn(),
  };
}
it('hands on live audio as it comes and holds none of it', async () => {
  const config = liveOptions();
  const capture = await captureLive({ ...config, microphone: 'selected-device' });
  expect(media).toHaveBeenCalledWith(
    expect.objectContaining({
      audio: expect.objectContaining({ deviceId: { exact: 'selected-device' } }),
      video: false,
    }),
  );
  expect(nodeOptions).toEqual({ live: true });
  const first = new Uint8Array(6400).fill(12);
  port.onmessage?.({ data: first });
  port.onmessage?.({ data: new Uint8Array(0) });
  port.onmessage?.({ data: 'finished' });
  expect(config.chunk.mock.calls).toEqual([[first]]);
  capture.stop();
  expect(track.stop).toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
  expect(disconnect).toHaveBeenCalled();
  // audio that was on its way when it stopped goes nowhere
  port.onmessage?.({ data: new Uint8Array(6400) });
  expect(config.chunk).toHaveBeenCalledOnce();
  capture.stop();
  expect(close).toHaveBeenCalledOnce();
});
it('stops a live capture when its session is cancelled or its microphone goes', async () => {
  const controller = new AbortController();
  await captureLive({ ...liveOptions(), signal: controller.signal });
  controller.abort();
  expect(track.stop).toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
  const config = liveOptions();
  await captureLive(config);
  track.onended?.();
  expect(config.failed).toHaveBeenCalledWith(
    'The microphone disconnected. Choose an available microphone and start again.',
  );
  expect(close).toHaveBeenCalledTimes(2);
});
it('opens no audio nodes for a live capture cancelled before the microphone answers', async () => {
  let ready!: (value: typeof stream) => void;
  media.mockImplementation(
    () =>
      new Promise((resolve) => {
        ready = resolve;
      }),
  );
  const controller = new AbortController();
  const result = captureLive({ ...liveOptions(), signal: controller.signal }).catch(
    (error: Error) => error,
  );
  controller.abort();
  ready(stream);
  expect(await result).toBeInstanceOf(Error);
  expect(track.stop).toHaveBeenCalledOnce();
  expect(module).not.toHaveBeenCalled();
});
it('lets go of the microphone when a live capture cannot be set up', async () => {
  module.mockRejectedValueOnce(new Error('Worklet unavailable'));
  await expect(captureLive(liveOptions())).rejects.toThrow('Worklet unavailable');
  expect(track.stop).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  const denied = Object.assign(new Error(''), { name: 'NotAllowedError' });
  media.mockRejectedValueOnce(denied);
  await expect(captureLive(liveOptions())).rejects.toThrow(/Microphone access is denied/i);
});
it('translates empty-message OverconstrainedError and NotFoundError from getUserMedia', async () => {
  const overconstrained = Object.assign(new Error(''), { name: 'OverconstrainedError' });
  media.mockRejectedValueOnce(overconstrained);
  await expect(captureAudio({ ...options(), microphone: 'unplugged-mic' })).rejects.toThrow(
    /not connected.*Settings/i,
  );

  const notFound = Object.assign(new Error(''), { name: 'NotFoundError' });
  media.mockRejectedValueOnce(notFound);
  await expect(captureAudio(options())).rejects.toThrow(/No microphone.*Settings/i);

  const denied = Object.assign(new Error(''), { name: 'NotAllowedError' });
  media.mockRejectedValueOnce(denied);
  await expect(captureAudio(options())).rejects.toThrow(/Microphone access is denied/i);

  const busy = Object.assign(new Error(''), { name: 'NotReadableError' });
  media.mockRejectedValueOnce(busy);
  await expect(captureAudio(options())).rejects.toThrow(/could not be opened/i);
});
