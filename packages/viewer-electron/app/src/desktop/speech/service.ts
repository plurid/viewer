import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  speechPreferencesSchema,
  speechRequestSchema,
  speechMaximumSeconds,
  type SpeechPreferences,
  type SpeechReply,
  type SpeechRequest,
  type SpeechSessionEvent,
  type SpeechSetupTask,
  type SpeechStatus,
  type SpeechCaptureStart,
} from '@/domain/speech/recognition';
import type { SpeechLiveEvent, SpeechLiveStart } from '@/domain/speech/live';
import { LiveTranscript } from './live-transcript';
import type { SpeechModels } from './models';
import type { SpeechRuntime } from './runtime';
import { DocumentStore } from '@/desktop/persistence/document-store';
import { errorMessage } from '@/domain/errors';
import type { SpeechProviders, SpeechProviderLease } from './providers';
import type { RecordingTranscripts } from './recording-transcripts';

interface Session {
  id: string;
  owner: number;
  state: 'requesting' | 'listening' | 'transcribing';
  controller: AbortController;
  preferences: SpeechPreferences;
  hostedProviderID?: string;
  target?:
    | { kind: 'local'; selected: Awaited<ReturnType<SpeechModels['selectedFile']>> }
    | { kind: 'hosted'; lease: SpeechProviderLease };
  timer: ReturnType<typeof setTimeout>;
}
/** A live transcript: the microphone stays open while its utterances are recognized. */
interface Live {
  id: string;
  owner: number;
  /** `stopping`: no more audio is taken, and what waits is still recognized. */
  state: 'requesting' | 'listening' | 'stopping';
  controller: AbortController;
  transcript?: LiveTranscript;
}
const microphoneDenied =
  'Microphone access is denied. Allow Viewer in System Settings → Privacy & Security → Microphone, then try again.';
interface Ports {
  settings(owner: number): boolean;
  human(owner: number): boolean;
  foreground?(owner: number): boolean;
  microphone(): SpeechStatus['microphone'];
  requestMicrophone(owner: number): Promise<boolean>;
  chooseModel(owner: number): Promise<string | undefined>;
  trashAttempt?(owner: number, id: string, forgetOnly: boolean): Promise<void>;
  event(owner: number, event: SpeechSessionEvent): void;
  /** What a live transcript tells the window that owns it. */
  live?(owner: number, event: SpeechLiveEvent): void;
  changed(): void;
}

/**
 * One explicit capture at a time: a recording that is transcribed when it ends, or a live
 * transcript recognized while it listens. Audio and transcripts never enter persistence.
 */
export class Speech {
  private store: DocumentStore<SpeechPreferences>;
  private preferences?: Promise<SpeechPreferences>;
  private session?: Session;
  private live?: Live;
  private setup = new Map<string, { owner: number; task: SpeechSetupTask; work: Promise<void> }>();
  private work?: Promise<SpeechReply>;
  private transcribing = false;
  private providerChecks = new Map<number, AbortController>();
  private closed = false;
  constructor(
    directory: string,
    private models: Pick<
      SpeechModels,
      'status' | 'describe' | 'request' | 'cancel' | 'selectedFile' | 'validateSelection'
    >,
    private runtime: Pick<SpeechRuntime, 'status' | 'transcribe'> &
      Partial<Pick<SpeechRuntime, 'session'>>,
    private ports: Ports,
    private hosted?: SpeechProviders,
    private recordings?: RecordingTranscripts,
  ) {
    this.store = new DocumentStore(path.join(directory, 'speech-preferences-v1.json'), (value) =>
      speechPreferencesSchema.parse(value),
    );
  }
  private settings(owner: number) {
    if (!this.ports.settings(owner)) throw new Error('Configure speech in Settings.');
  }
  private prefs() {
    return (this.preferences ??= this.store
      .load()
      .then((value) => value ?? speechPreferencesSchema.parse({}))
      .catch((error) => {
        this.preferences = undefined;
        throw error;
      }));
  }
  async status(owner: number): Promise<SpeechStatus> {
    return {
      models: await this.models.status(),
      preferences: await this.prefs(),
      microphone: this.ports.microphone(),
      ...(this.hosted ? { hosted: await this.hosted.status() } : {}),
      setup: [...this.setup.values()]
        .filter((item) => item.owner === owner)
        .map((item) => item.task),
    };
  }
  async request(raw: SpeechRequest, owner: number): Promise<SpeechReply> {
    if (this.closed || !this.ports.human(owner))
      throw new Error('Speech input is available only to the person in a trusted Viewer window.');
    const request = speechRequestSchema.parse(raw);
    if (request.kind === 'status') return this.status(owner);
    if (request.kind === 'provider-check') {
      this.settings(owner);
      if (!this.hosted) throw new Error('This build of Viewer can’t use hosted speech.');
      if (this.providerChecks.has(owner))
        throw new Error('A speech provider check is already running.');
      const controller = new AbortController();
      this.providerChecks.set(owner, controller);
      try {
        await this.hosted.check(request.id, controller.signal);
        controller.signal.throwIfAborted();
        if (!this.ports.human(owner)) throw new Error('The Settings window closed.');
        return this.status(owner);
      } finally {
        if (this.providerChecks.get(owner) === controller) this.providerChecks.delete(owner);
      }
    }
    if (
      request.kind === 'provider-save' ||
      request.kind === 'provider-remove' ||
      request.kind === 'provider-key' ||
      request.kind === 'provider-consent'
    ) {
      this.settings(owner);
      if (!this.hosted) throw new Error('This build of Viewer can’t use hosted speech.');
      await this.hosted.request(request);
      return this.status(owner);
    }
    if (request.kind === 'preferences') {
      this.settings(owner);
      await this.store.save(request.preferences);
      this.preferences = Promise.resolve(request.preferences);
      this.ports.changed();
      return this.status(owner);
    }
    if (request.kind === 'trash-setup' || request.kind === 'forget-setup') {
      this.settings(owner);
      if (!this.ports.trashAttempt) throw new Error('Review the download in Settings.');
      await this.ports.trashAttempt(owner, request.id, request.kind === 'forget-setup');
      return this.status(owner);
    }
    if (request.kind === 'setup') {
      this.settings(owner);
      if ([...this.setup.values()].filter((item) => item.task.state === 'running').length >= 4)
        throw new Error('Finish or cancel a pending speech setup first.');
      const source = request.action === 'import' ? await this.ports.chooseModel(owner) : undefined;
      if (request.action === 'import' && !source) return null;
      const setup = source
        ? { kind: 'import' as const, model: request.model, source }
        : { kind: request.action as 'install' | 'use', model: request.model };
      await this.models.describe(setup);
      if (this.closed || !this.ports.human(owner))
        throw new Error('The speech settings window closed.');
      if ([...this.setup.values()].filter((item) => item.task.state === 'running').length >= 4)
        throw new Error('Finish or cancel a pending speech setup first.');
      const id = randomUUID(),
        task: SpeechSetupTask = { id, model: request.model, state: 'running' };
      for (const [key, item] of this.setup)
        if (this.setup.size >= 8 && item.task.state !== 'running') this.setup.delete(key);
      const work = this.models
        .request(setup, id)
        .then(async () => {
          if (task.state !== 'running') return;
          if (setup.kind !== 'use')
            await this.models.request({ kind: 'use', model: setup.model }, id);
          if (task.state === 'running') task.state = 'completed';
        })
        .catch((error) => {
          if (task.state === 'running') {
            task.state = 'failed';
            task.message = errorMessage(error);
          }
        })
        .finally(() => this.ports.changed());
      this.setup.set(id, { owner, task, work });
      this.ports.changed();
      return { id };
    }
    if (request.kind === 'cancel-setup') {
      const setup = this.setup.get(request.id);
      if (!setup || setup.owner !== owner) throw new Error('This setup belongs to another window.');
      setup.task.state = 'cancelled';
      this.models.cancel(request.id);
      this.ports.changed();
      return null;
    }
    if (request.kind === 'cancel') {
      if (this.session && (this.session.owner !== owner || this.session.id !== request.id))
        throw new Error('This recording belongs to another window.');
      this.cancelSession(owner);
      return null;
    }
    if (request.kind === 'begin') return this.begin(owner, request.id);
    if (request.kind === 'live-begin') return this.beginLive(owner, request.id);
    if (request.kind === 'live-audio') {
      const live = this.live;
      if (!live || live.owner !== owner || live.id !== request.id || live.state !== 'listening')
        throw new Error('This live transcript has ended or belongs to another window.');
      live.transcript!.push(request.pcm);
      return null;
    }
    if (request.kind === 'live-stop' || request.kind === 'live-cancel') {
      const live = this.live;
      // a session that already ended by itself has nothing left to stop
      if (!live || live.id !== request.id) return null;
      if (live.owner !== owner) throw new Error('This live transcript belongs to another window.');
      if (request.kind === 'live-cancel' || !live.transcript) {
        this.endLive(owner);
        return null;
      }
      // the microphone is let go now; what was heard is still recognized
      live.state = 'stopping';
      await live.transcript.finish();
      return null;
    }
    if (request.kind === 'recording-begin') {
      if (!this.recordings) throw new Error('This build of Viewer can’t transcribe recordings.');
      const { language } = await this.prefs();
      if (this.closed || !this.ports.human(owner)) throw new Error('The window closed.');
      return this.recordings.begin(owner, request, language);
    }
    if (request.kind === 'recording-stop') {
      await this.recordings?.stop(owner, request.id);
      return null;
    }
    if (request.kind !== 'transcribe') throw new Error('Unknown speech request.');
    const session = this.session;
    if (
      !session ||
      session.owner !== owner ||
      session.id !== request.id ||
      session.state !== 'listening'
    )
      throw new Error('This recording has ended or belongs to another window.');
    session.state = 'transcribing';
    clearTimeout(session.timer);
    this.transcribing = true;
    this.ports.event(owner, { id: session.id, state: 'transcribing' });
    this.work = (async () => {
      try {
        const target = session.target;
        if (!target) throw new Error('The speech model is no longer available.');
        const result =
          target.kind === 'hosted'
            ? await this.hosted!.transcribe(
                target.lease,
                request.pcm,
                session.preferences.language,
                session.controller.signal,
              )
            : await this.runtime.transcribe(
                target.selected.file,
                target.selected.model,
                request.pcm,
                session.preferences.language,
                session.controller.signal,
              );
        session.controller.signal.throwIfAborted();
        if (target.kind === 'local') await this.models.validateSelection(target.selected.recordID);
        session.controller.signal.throwIfAborted();
        this.ports.event(owner, { id: session.id, state: 'completed' });
        return result;
      } catch (error) {
        if (!session.controller.signal.aborted)
          this.ports.event(owner, {
            id: session.id,
            state: 'failed',
            message: errorMessage(error),
          });
        throw error;
      } finally {
        this.transcribing = false;
        if (this.session === session) this.session = undefined;
      }
    })();
    return this.work;
  }
  /**
   * Starts a live transcript: the selected local model is loaded once into a helper that lives as
   * long as the session, and the window may then capture the microphone until the session ends.
   */
  private async beginLive(owner: number, id: string): Promise<SpeechLiveStart> {
    if (this.session || this.transcribing)
      throw new Error('Finish or cancel the current recording first.');
    if (this.live)
      throw new Error(
        this.live.owner === owner
          ? 'A live transcript is already running in this window.'
          : 'A live transcript is running in another window. Stop it first.',
      );
    if (!this.runtime.session || !this.ports.live)
      throw new Error('This build of Viewer can’t transcribe live audio.');
    const controller = new AbortController();
    // Reserved before any asynchronous work, as a recording is.
    const live: Live = { id, owner, state: 'requesting', controller };
    this.live = live;
    try {
      const preferences = await this.prefs();
      const status = await this.runtime.status();
      controller.signal.throwIfAborted();
      if (!status.recognitionAvailable) throw new Error(status.reason);
      const selected = await this.models.selectedFile();
      controller.signal.throwIfAborted();
      if (this.closed || !this.ports.human(owner))
        throw new Error('Speech capture is no longer available.');
      const microphoneBefore = this.ports.microphone();
      const granted = await this.ports.requestMicrophone(owner);
      if (!this.closed && this.ports.microphone() !== microphoneBefore) this.ports.changed();
      if (!granted) throw new Error(microphoneDenied);
      controller.signal.throwIfAborted();
      const recognizer = await this.runtime.session(
        selected.file,
        preferences.language,
        controller.signal,
      );
      try {
        await this.models.validateSelection(selected.recordID);
        controller.signal.throwIfAborted();
        if (this.closed || this.live !== live || !this.ports.human(owner))
          throw new Error('The live transcript was canceled.');
      } catch (error) {
        recognizer.close();
        throw error;
      }
      const transcript = new LiveTranscript(id, recognizer, (event) => {
        if (event.kind === 'ended' && this.live === live) this.live = undefined;
        this.ports.live?.(owner, event);
      });
      live.transcript = transcript;
      // a helper that goes away by itself ends the session, with the reason
      void recognizer.closed.then(() =>
        transcript.end('Local transcription stopped. Start the live transcript again.'),
      );
      live.state = 'listening';
      return {
        id,
        microphone: preferences.microphone,
        language: preferences.language,
        model: selected.model,
      };
    } catch (error) {
      if (this.live === live) this.live = undefined;
      throw error;
    }
  }
  /** Ends a window's live transcript now. The session is told before its helper is stopped. */
  private endLive(owner: number, reason?: string): void {
    const live = this.live;
    if (live?.owner !== owner) return;
    if (live.transcript) live.transcript.end(reason);
    else this.live = undefined;
    live.controller.abort();
  }
  private async begin(owner: number, id: string): Promise<SpeechCaptureStart> {
    if (this.session || this.transcribing)
      throw new Error('Finish or cancel the current recording first.');
    if (this.live) throw new Error('Stop the live transcript first.');
    const controller = new AbortController();
    // Reserve before any asynchronous work so releasing a held key cannot start a late recording.
    const session: Session = {
      id,
      owner,
      state: 'requesting',
      controller,
      preferences: speechPreferencesSchema.parse({}),
      timer: setTimeout(() => this.cancelSession(owner), (speechMaximumSeconds + 15) * 1000),
    };
    this.session = session;
    try {
      session.preferences = await this.prefs();
      if (session.preferences.backend === 'hosted') {
        if (!this.hosted) throw new Error('This build of Viewer can’t use hosted speech.');
        session.hostedProviderID = session.preferences.providerID;
        session.target = {
          kind: 'hosted',
          lease: await this.hosted.prepare(
            session.preferences.providerID,
            session.preferences.language,
          ),
        };
      } else {
        const status = await this.runtime.status();
        controller.signal.throwIfAborted();
        if (!status.recognitionAvailable) throw new Error(status.reason);
        session.target = { kind: 'local', selected: await this.models.selectedFile() };
      }
      controller.signal.throwIfAborted();
      if (this.closed || !this.ports.human(owner))
        throw new Error('Speech capture is no longer available.');
      const microphoneBefore = this.ports.microphone();
      const granted = await this.ports.requestMicrophone(owner);
      if (!this.closed && this.ports.microphone() !== microphoneBefore) this.ports.changed();
      if (!granted) throw new Error(microphoneDenied);
      controller.signal.throwIfAborted();
      if (
        this.session !== session ||
        !this.ports.human(owner) ||
        this.ports.foreground?.(owner) === false
      )
        throw new Error('The recording was canceled.');
      session.state = 'listening';
      this.ports.event(owner, { id, state: 'listening' });
      const target = session.target;
      return {
        id,
        preferences: session.preferences,
        processing:
          target.kind === 'hosted'
            ? {
                kind: 'hosted',
                providerID: target.lease.provider.id,
                providerName: target.lease.provider.name,
                endpoint: target.lease.provider.endpoint,
                model: target.lease.provider.model,
              }
            : { kind: 'local' },
      };
    } catch (error) {
      clearTimeout(session.timer);
      if (this.session === session) this.session = undefined;
      throw error;
    }
  }
  /** Whether a window may capture the microphone now: its recording or live transcript listens. */
  allowsMicrophone(owner: number): boolean {
    return (this.dictating(owner) || this.listeningLive(owner)) && this.ports.human(owner);
  }
  /** A recording of this window is listening: one that ends when the window is left. */
  dictating(owner: number): boolean {
    return !!this.session && this.session.owner === owner && this.session.state === 'listening';
  }
  private listeningLive(owner: number): boolean {
    return !!this.live && this.live.owner === owner && this.live.state === 'listening';
  }
  allowsMicrophoneEnumeration(owner: number): boolean {
    return (
      !this.closed &&
      this.ports.settings(owner) &&
      this.ports.human(owner) &&
      this.ports.microphone() === 'granted'
    );
  }
  /**
   * A recording is open or being read, or a live transcript runs: what the Mac says aloud now
   * would end up in it.
   */
  get recording(): boolean {
    return !!this.session || !!this.live;
  }
  stopRecording(owner: number): void {
    this.cancelSession(owner);
  }
  invalidateProvider(id: string): void {
    if (this.session?.hostedProviderID === id) this.cancelSession(this.session.owner);
  }
  private cancelSession(owner: number): void {
    const session = this.session;
    if (session?.owner === owner) {
      clearTimeout(session.timer);
      session.controller.abort();
      this.session = undefined;
      this.ports.event(owner, { id: session.id, state: 'cancelled' });
    }
  }
  stopOwner(owner: number): void {
    this.providerChecks.get(owner)?.abort();
    this.providerChecks.delete(owner);
    this.cancelSession(owner);
    this.endLive(owner);
    void this.recordings?.stop(owner);
    for (const { owner: initiator, task } of this.setup.values())
      if (owner === initiator && task.state === 'running') {
        task.state = 'cancelled';
        this.models.cancel(task.id);
      }
  }
  async close(): Promise<void> {
    this.closed = true;
    for (const owner of this.providerChecks.keys()) this.stopOwner(owner);
    if (this.session) this.stopOwner(this.session.owner);
    if (this.live) this.endLive(this.live.owner);
    for (const { owner } of this.setup.values()) this.stopOwner(owner);
    await Promise.allSettled([...this.setup.values()].map((item) => item.work));
    await this.work?.catch(() => {});
    await this.recordings?.close();
    await this.store.flush();
    await this.hosted?.close();
  }
}
