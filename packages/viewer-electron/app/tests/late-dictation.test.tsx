// @vitest-environment jsdom
/** The Dictate keys work before the code of a spoken request has arrived. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SpeechRequest } from '@/domain/speech/recognition';

const audio = vi.hoisted(() => ({ capture: vi.fn(), cancel: vi.fn() }));
vi.mock('@/renderer/speech/capture', () => ({ captureAudio: audio.capture }));

const listening = 'Listening. Release the keys to send it.';
const keys = { key: ' ', code: 'Space', ctrlKey: true, shiftKey: true };
let speech: ReturnType<typeof vi.fn<(request: SpeechRequest) => Promise<unknown>>>;
let arrive: () => void;
let fail: (error: Error) => void;
let messages: () => readonly string[];

beforeEach(async () => {
  vi.resetModules();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  audio.capture.mockReset().mockResolvedValue({ finish: vi.fn(), cancel: audio.cancel });
  speech = vi.fn(async (request: SpeechRequest) =>
    request.kind === 'begin' ? { id: request.id, preferences: { microphone: '' } } : null,
  );
  vi.stubGlobal('viewer', { speech, onEvent: () => () => {}, save: async () => {} });
  const arrived = new Promise<void>((resolve, reject) => {
    arrive = resolve;
    fail = reject;
  });
  arrived.catch(() => {});
  const { lazyComponent } = await import('@/renderer/ui/lazy');
  vi.doMock('@/renderer/ui/lazy', async (original) => ({
    ...(await original<object>()),
    // the module loads for real; when it arrives is the test's choice
    lazyComponent: (load: () => Promise<never>) =>
      lazyComponent(async () => {
        await arrived;
        return load();
      }),
  }));
  const store = await import('@/renderer/state/store');
  store.initialize({
    home: '/fixture',
    platform: 'darwin',
    state: null,
    locations: [],
    openPaths: [],
  });
  messages = () => [JSON.stringify(store.getState())];
  const { SpeechControls } = await import('@/renderer/speech/SpeechControls');
  const commands = await import('@/renderer/commands/context');
  const registry = await import('@/renderer/commands/registry');
  render(
    <commands.CommandsContext.Provider value={new registry.CommandRegistry()}>
      <SpeechControls onEdit={() => {}} />
    </commands.CommandsContext.Provider>,
  );
});
afterEach(() => {
  cleanup();
  vi.doUnmock('@/renderer/ui/lazy');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('listens once the code arrives, while the keys are still held', async () => {
  fireEvent.keyDown(window, keys);
  expect(speech).not.toHaveBeenCalled();
  await act(async () => arrive());
  await screen.findByText(listening);
  expect(speech.mock.calls.filter(([request]) => request.kind === 'begin')).toHaveLength(1);
});

it('never listens on after keys that came up before the code arrived', async () => {
  // a microphone takes longer to open than a window takes to draw
  audio.capture.mockReturnValue(new Promise(() => {}));
  fireEvent.keyDown(window, keys);
  fireEvent.keyUp(window, keys);
  await act(async () => arrive());
  await screen.findByText(/The keys came up before the microphone was ready/);
  await act(async () => {});
  expect(screen.queryByText(listening)).toBeNull();
  const kinds = speech.mock.calls.map(([request]) => request.kind);
  expect(kinds).toContain('cancel');
});

it('forgets the request on Escape before the code arrives', async () => {
  fireEvent.keyDown(window, keys);
  fireEvent.keyDown(window, { key: 'Escape' });
  await act(async () => arrive());
  expect(speech).not.toHaveBeenCalled();
});

it('says so when the code cannot be loaded', async () => {
  fireEvent.keyDown(window, keys);
  await act(async () => fail(new Error('Part is missing')));
  await vi.waitFor(() => expect(messages().join()).toContain('Part is missing'));
  expect(speech).not.toHaveBeenCalled();
});
