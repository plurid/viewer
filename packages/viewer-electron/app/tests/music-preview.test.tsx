// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { context } from './support/readers';
import MusicPreview from '../src/renderer/previews/modules/MusicPreview';
import { PreviewFrameContext } from '../src/renderer/previews/controls';
import type { SelectionReader } from '../src/renderer/previews/selection';
import type { Score } from '../src/domain/previews/music/timeline';

const score: Score = {
  title: 'Crossing',
  duration: 2,
  tempos: [
    { start: 0, bpm: 120 },
    { start: 1.5, bpm: 60 },
  ],
  tracks: ['Piano', 'Viola'],
  notes: [
    { start: 0, end: 1, track: 0, pitch: 60, velocity: 50 },
    { start: 0.5, end: 1.5, track: 1, pitch: 64, velocity: 90 },
    { start: 1.5, end: 2, track: 1, pitch: 67, velocity: 100 },
  ],
};

function setup() {
  const close = vi.fn(async () => {});
  const resume = vi.fn(async () => {});
  const start = vi.fn();
  const frequency = { value: 0 };
  vi.stubGlobal(
    'AudioContext',
    class {
      close = close;
      resume = resume;
      currentTime = 0;
      state = 'running';
      createGain() {
        return {
          gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
        };
      }
      createOscillator() {
        return { frequency, connect: vi.fn(), start, stop: vi.fn() };
      }
    },
  );
  vi.stubGlobal(
    'Worker',
    class {
      onmessage?: (event: MessageEvent) => void;
      postMessage({ id }: { id: number }) {
        this.onmessage?.(new MessageEvent('message', { data: { id, value: score } }));
      }
      terminate() {}
    },
  );
  const state = { get: () => undefined, set: vi.fn() };
  const ctx = { ...context('Crossing.mid', ''), state };
  const selections = new Set<SelectionReader>();
  const frame = { selections, details: () => () => {} };
  const display = (active: boolean) => (
    <PreviewFrameContext value={frame}>
      <MusicPreview {...ctx} active={active} />
    </PreviewFrameContext>
  );
  const view = render(display(true));
  return {
    close,
    resume,
    start,
    frequency,
    state,
    view,
    display,
    read: () => [...selections][0]?.(),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it('navigates the notes of one part, saves the position and shares the current chord without playing', async () => {
  const { read, resume, state } = setup();
  expect(await screen.findByText('Crossing')).toBeTruthy();
  expect(screen.getByLabelText('Piano roll')).toBeTruthy();
  const next = screen.getByRole('button', { name: 'Next note' });
  fireEvent.click(next);
  expect(read()?.text).toContain('C4');
  expect(read()?.text).toContain('E4');
  fireEvent.click(screen.getByRole('button', { name: 'Part All parts' }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: /Viola/ }));
  expect(read()?.text).not.toContain('C4');
  fireEvent.click(next);
  expect(screen.getByText('60 BPM')).toBeTruthy();
  expect(read()).toMatchObject({ anchor: { kind: 'media', seconds: 1.5 } });
  expect(read()?.text).toMatch(/Viola.*G4/);
  expect(state.set).toHaveBeenCalledWith('media.position', 1.5);
  expect(resume).not.toHaveBeenCalled();
});

it('plays only on request, stops on losing focus and never restarts when activated', async () => {
  const { start, resume, close, view, display, frequency } = setup();
  fireEvent.click(await screen.findByRole('button', { name: 'Play' }));
  await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  expect(frequency.value).toBeCloseTo(261.626);
  expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
  view.rerender(display(false));
  expect(close).toHaveBeenCalledTimes(1);
  view.rerender(display(true));
  expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
  expect(resume).toHaveBeenCalledTimes(1);
});

it('keeps the score readable if the audio device refuses playback', async () => {
  const { close, resume } = setup();
  resume.mockRejectedValueOnce(new Error('device unavailable'));
  fireEvent.click(await screen.findByRole('button', { name: 'Play' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/audio/i);
  expect(screen.getByLabelText('Piano roll')).toBeTruthy();
  expect(close).toHaveBeenCalledTimes(1);
});
