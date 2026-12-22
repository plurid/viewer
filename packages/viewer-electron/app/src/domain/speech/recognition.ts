import { tr } from '@/domain/language/text';
import { z } from 'zod';
import type { SpeechModelsSnapshot } from './models';
import { speechProviderRequestSchema, type SpeechProvidersSnapshot } from './providers';

import { speechMaximumBytes } from './audio-format';
import { liveChunkBytes } from './live';
import type { SpeechLiveStart } from './live';
import { recordingLimits } from './recordings';
import type { SpeechRecordingStart } from './recordings';
export { speechSampleRate, speechMaximumSeconds, speechMaximumBytes } from './audio-format';
export const speechLanguages = [
  ['auto', tr('Detect language')],
  ['en', 'English'],
  ['ro', tr('Romanian')],
  ['de', tr('German')],
  ['fr', tr('French')],
  ['es', tr('Spanish')],
  ['it', tr('Italian')],
  ['pt', tr('Portuguese')],
  ['nl', tr('Dutch')],
  ['pl', tr('Polish')],
  ['uk', tr('Ukrainian')],
  ['ru', tr('Russian')],
  ['zh', tr('Chinese')],
  ['ja', tr('Japanese')],
  ['ko', tr('Korean')],
  ['ar', tr('Arabic')],
  ['hi', tr('Hindi')],
  ['tr', tr('Turkish')],
  ['el', tr('Greek')],
  ['hu', tr('Hungarian')],
] as const;
export type SpeechLanguage = (typeof speechLanguages)[number][0];
export const speechPreferencesSchema = z
  .object({
    language: z.enum(speechLanguages.map(([id]) => id)).default('auto'),
    microphone: z.string().max(500).default(''),
    backend: z.enum(['local', 'hosted']).optional(),
    providerID: z.uuid().optional(),
  })
  .strict();
export type SpeechPreferences = z.infer<typeof speechPreferencesSchema>;
export interface SpeechRuntimeStatus {
  name: 'whisper.cpp';
  version?: string;
  recognitionAvailable: boolean;
  reason: string;
}
export interface SpeechTranscript {
  text: string;
  language: string;
  seconds: number;
  milliseconds: number;
  model: string;
}
export interface SpeechSessionEvent {
  id: string;
  state: 'listening' | 'transcribing' | 'completed' | 'cancelled' | 'failed';
  message?: string;
}
export interface SpeechSetupTask {
  id: string;
  model: string;
  state: 'running' | 'completed' | 'cancelled' | 'failed';
  message?: string;
}
export interface SpeechStatus {
  models: SpeechModelsSnapshot;
  preferences: SpeechPreferences;
  microphone: 'not-determined' | 'granted' | 'denied' | 'restricted' | 'unknown';
  setup: SpeechSetupTask[];
  hosted?: SpeechProvidersSnapshot;
}
export type SpeechProcessing =
  | { kind: 'local' }
  | { kind: 'hosted'; providerID: string; providerName: string; endpoint: string; model: string };
export interface SpeechCaptureStart {
  id: string;
  preferences: SpeechPreferences;
  processing?: SpeechProcessing;
}
export type SpeechReply =
  | SpeechStatus
  | SpeechTranscript
  | SpeechCaptureStart
  | SpeechLiveStart
  | SpeechRecordingStart
  | { id: string }
  | null;
export const speechRequestSchema = z.discriminatedUnion('kind', [
  ...speechProviderRequestSchema.options,
  z.object({ kind: z.literal('status') }).strict(),
  z.object({ kind: z.literal('preferences'), preferences: speechPreferencesSchema }).strict(),
  z
    .object({
      kind: z.literal('setup'),
      action: z.enum(['install', 'use', 'import']),
      model: z.string().min(1).max(100),
    })
    .strict(),
  z.object({ kind: z.literal('forget-setup'), id: z.uuid() }).strict(),
  z.object({ kind: z.literal('trash-setup'), id: z.uuid() }).strict(),
  z.object({ kind: z.literal('cancel-setup'), id: z.uuid() }).strict(),
  z.object({ kind: z.literal('begin'), id: z.uuid() }).strict(),
  z
    .object({
      kind: z.literal('transcribe'),
      id: z.uuid(),
      pcm: z
        .instanceof(Uint8Array)
        .refine(
          (value) =>
            value.byteLength >= 3200 &&
            value.byteLength <= speechMaximumBytes &&
            value.byteLength % 2 === 0,
          'Record between 0.1 and 60 seconds of mono audio.',
        ),
    })
    .strict(),
  z.object({ kind: z.literal('cancel'), id: z.uuid() }).strict(),
  // a live transcript: begun once, fed while it listens, stopped (what waits is still recognized)
  // or canceled (it ends at once)
  z.object({ kind: z.literal('live-begin'), id: z.uuid() }).strict(),
  z
    .object({
      kind: z.literal('live-audio'),
      id: z.uuid(),
      pcm: z
        .instanceof(Uint8Array)
        .refine(
          (value) =>
            value.byteLength >= 2 &&
            value.byteLength <= liveChunkBytes &&
            value.byteLength % 2 === 0,
          'Send at most two seconds of mono audio at a time.',
        ),
    })
    .strict(),
  z.object({ kind: z.literal('live-stop'), id: z.uuid() }).strict(),
  // subtitles from a recording: `from` is where an earlier transcription of it stopped
  z
    .object({
      kind: z.literal('recording-begin'),
      id: z.uuid(),
      path: z.string().startsWith('/').max(32768),
      from: z.number().min(0).max(recordingLimits.seconds),
    })
    .strict(),
  z.object({ kind: z.literal('recording-stop'), id: z.uuid() }).strict(),
  z.object({ kind: z.literal('live-cancel'), id: z.uuid() }).strict(),
]);

export type SpeechRequest = z.infer<typeof speechRequestSchema>;

/** PCM is mono signed little-endian 16-bit, keeping the inference boundary format-free. */
export function pcmEnergy(bytes: Uint8Array): number {
  if (bytes.byteLength % 2) throw new Error('Audio has an incomplete sample.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let sum = 0;
  for (let i = 0; i < bytes.byteLength; i += 2) sum += (view.getInt16(i, true) / 32768) ** 2;
  return Math.sqrt(sum / Math.max(1, bytes.byteLength / 2));
}
