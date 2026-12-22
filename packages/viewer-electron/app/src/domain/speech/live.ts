import { speechSampleRate } from './audio-format';
import type { TranscriptGap, TranscriptLine } from '@/domain/live-input/transcript';

/** The most audio one `live-audio` request carries: two seconds. A window sends less, more often. */
export const liveChunkBytes = speechSampleRate * 2 * 2;

/** How recognition stands against live audio, for the plane to say. */
export interface LiveRecognitionState {
  /** An utterance is being recognized now. */
  recognizing: boolean;
  /** Seconds of speech waiting for the recognizer. */
  waitingSeconds: number;
  /** More is waiting than a recognizer that keeps up would leave. */
  behind: boolean;
  /** Seconds of audio skipped since the session began. */
  skippedSeconds: number;
}

/** What a live session tells the window that owns it. */
export type SpeechLiveEvent =
  | { id: string; kind: 'line'; line: TranscriptLine }
  | { id: string; kind: 'gap'; gap: TranscriptGap }
  | { id: string; kind: 'state'; state: LiveRecognitionState }
  /** The session is over. A reason is given when it did not end by the person's Stop. */
  | { id: string; kind: 'ended'; reason?: string };

/** What a window learns when a live session may start capturing. */
export interface SpeechLiveStart {
  id: string;
  /** The microphone chosen in Settings, or empty for the system's. */
  microphone: string;
  language: string;
  /** The installed model that recognizes this session. */
  model: string;
}
