import { tr } from '@/domain/language/text';
import { useSyncExternalStore } from 'react';
import { errorText } from '@/renderer/ui/error-text';
import { transcriptLimits, transcriptSeconds } from '@/domain/live-input/transcript';
import type { TranscriptEntry } from '@/domain/live-input/transcript';
import type { LiveRecognitionState, SpeechLiveEvent } from '@/domain/speech/live';
import { pcmEnergy } from '@/domain/speech/recognition';
import { captureLive } from './capture';
import type { LiveCapture } from './capture';

export type LivePhase = 'idle' | 'starting' | 'listening' | 'stopping';

/** A window's live transcript: what was heard so far, and the session that is adding to it. */
export interface LiveTranscriptState {
  phase: LivePhase;
  /** Everything heard since the transcript was last cleared, over one session or several. */
  entries: readonly TranscriptEntry[];
  /** Why the last session did not start, or ended by itself. */
  error: string;
  /** The microphone's level now, of full scale. */
  level: number;
  recognition?: LiveRecognitionState;
  /** When the transcript's first session began. */
  started?: number;
  /** The model recognizing the session under way. */
  model?: string;
}

interface Session {
  id: string;
  controller: AbortController;
  /** The audio before this session: its entries are placed after it. */
  offset: number;
  capture?: LiveCapture;
}

export const liveTranscriptFullNote = tr(
  'This transcript is full. Save it, then clear it to start a new one.',
);

const initial: LiveTranscriptState = { phase: 'idle', entries: [], error: '', level: 0 };
let state = initial;
let session: Session | undefined;
let listening: (() => void) | undefined;
const subscribers = new Set<() => void>();

function set(next: Partial<LiveTranscriptState>): void {
  state = { ...state, ...next };
  for (const subscriber of subscribers) subscriber();
}

export const liveTranscript = (): LiveTranscriptState => state;
export function useLiveTranscript(): LiveTranscriptState {
  return useSyncExternalStore((subscriber) => {
    subscribers.add(subscriber);
    return () => subscribers.delete(subscriber);
  }, liveTranscript);
}

const characters = (entries: readonly TranscriptEntry[]) =>
  entries.reduce((total, entry) => total + (entry.kind === 'line' ? entry.text.length : 0), 0);

/** Whether the transcript can take more: a session's own limit is checked on the desktop. */
export function liveTranscriptHasRoom(entries: readonly TranscriptEntry[]): boolean {
  return (
    entries.length < transcriptLimits.entries &&
    characters(entries) < transcriptLimits.characters &&
    transcriptSeconds(entries) < transcriptLimits.seconds
  );
}

/** What a session that ended by itself says when the transcript has no room left. */
const fullNote = () => (liveTranscriptHasRoom(state.entries) ? '' : liveTranscriptFullNote);

/** Ends the session in this window: the microphone first. */
function release(current: Session): void {
  if (session === current) session = undefined;
  current.capture?.stop();
  current.controller.abort();
}

function heard(event: SpeechLiveEvent): void {
  const current = session;
  if (!current || event.id !== current.id) return;
  if (event.kind === 'state') {
    set({ recognition: event.state });
    return;
  }
  if (event.kind === 'ended') {
    release(current);
    set({ phase: 'idle', level: 0, recognition: undefined, error: event.reason ?? fullNote() });
    return;
  }
  const entry: TranscriptEntry = event.kind === 'line' ? event.line : event.gap;
  const entries = [
    ...state.entries,
    { ...entry, start: entry.start + current.offset, end: entry.end + current.offset },
  ];
  set({ entries });
  // sessions one after another fill the same transcript: the one that fills it is stopped
  if (state.phase === 'listening' && !liveTranscriptHasRoom(entries)) {
    void stopLiveTranscript();
  }
}

function listen(): void {
  listening ??= window.viewer.onEvent((event) => {
    if (event.type === 'speech-live') heard(event.event);
  });
}

function fail(current: Session, message: string): void {
  if (session !== current) return;
  release(current);
  void window.viewer.speech({ kind: 'live-cancel', id: current.id }).catch(() => {});
  set({
    phase: 'idle',
    level: 0,
    recognition: undefined,
    error: message.trim() || tr('The live transcript could not start. Try again.'),
  });
}

/** Starts listening. What is heard is added after what the transcript already holds. */
export async function startLiveTranscript(): Promise<void> {
  if (session) return;
  if (!liveTranscriptHasRoom(state.entries)) {
    set({ error: liveTranscriptFullNote });
    return;
  }
  listen();
  const current: Session = {
    id: crypto.randomUUID(),
    controller: new AbortController(),
    offset: transcriptSeconds(state.entries),
  };
  session = current;
  set({ phase: 'starting', error: '', level: 0, recognition: undefined });
  try {
    const started = await window.viewer.speech({ kind: 'live-begin', id: current.id });
    current.controller.signal.throwIfAborted();
    if (!started || !('model' in started) || !('microphone' in started)) {
      throw new Error(tr('The live transcript did not start. Try again.'));
    }
    const capture = await captureLive({
      microphone: started.microphone,
      signal: current.controller.signal,
      chunk: (pcm) => {
        // audio on its way when Stop was pressed is not sent: the desktop would refuse it
        if (session !== current || state.phase === 'stopping') return;
        set({ level: pcmEnergy(pcm) });
        window.viewer
          .speech({ kind: 'live-audio', id: current.id, pcm })
          .catch((error) => fail(current, errorText(error)));
      },
      failed: (message) => fail(current, message),
    });
    if (session !== current) {
      capture.stop();
      return;
    }
    current.capture = capture;
    set({ phase: 'listening', model: started.model, started: state.started ?? Date.now() });
  } catch (error) {
    fail(current, errorText(error));
  }
}

/**
 * Stops listening. The microphone is let go at once; what was already heard is still recognized,
 * and the session ends when the last of it is.
 */
export async function stopLiveTranscript(): Promise<void> {
  const current = session;
  if (!current) return;
  if (state.phase === 'starting') {
    cancelLiveTranscript();
    return;
  }
  if (state.phase !== 'listening') return;
  current.capture?.stop();
  current.capture = undefined;
  set({ phase: 'stopping', level: 0 });
  try {
    await window.viewer.speech({ kind: 'live-stop', id: current.id });
  } catch (error) {
    fail(current, errorText(error));
    return;
  }
  // the desktop says when it ended; this is for an answer that came without it
  if (session === current) {
    release(current);
    set({ phase: 'idle', recognition: undefined, error: fullNote() });
  }
}

/** Ends the session now: what was not yet recognized is let go. */
export function cancelLiveTranscript(): void {
  const current = session;
  if (!current) return;
  release(current);
  void window.viewer.speech({ kind: 'live-cancel', id: current.id }).catch(() => {});
  set({ phase: 'idle', level: 0, recognition: undefined });
}

/** Empties the transcript. Not while a session adds to it: its times follow what is there. */
export function clearLiveTranscript(): void {
  if (session) return;
  set({ entries: [], error: '', started: undefined });
}

/** For tests: a window that never listened. */
export function resetLiveTranscript(): void {
  if (session) release(session);
  listening?.();
  listening = undefined;
  state = initial;
  for (const subscriber of subscribers) subscriber();
}
