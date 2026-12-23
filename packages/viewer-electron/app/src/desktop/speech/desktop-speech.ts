import path from 'node:path';
import { systemPreferences } from 'electron';
import type { DesktopEvent } from '@/domain/contracts';
import { tr } from '@/domain/language/text';
import type { SpeechLiveEvent } from '@/domain/speech/live';
import type { FileAccess } from '@/desktop/files/file-access';
import type { SecretCipher } from '@/desktop/native/secrets';
import { Credentials } from '@/desktop/models/providers';
import { assetPath, processorFolder } from '@/desktop/native/assets';
import { openOnce } from '@/desktop/native/dialogs';
import type { ReviewedFile } from '@/desktop/native/reviewed-file';
import { askToSendRecordings } from '@/desktop/native/service-questions';
import type { Transforms } from '@/desktop/transforms/transforms';
import type { AgentDispatches } from '@/desktop/windows/agent-dispatch';
import type { WindowRecords } from '@/desktop/windows/window-records';
import { liveInputEnabled } from './live-input-switch';
import { SpeechModels } from './models';
import { SpeechProviders } from './providers';
import { RecordingTranscripts } from './recording-transcripts';
import { SpeechRuntime } from './runtime';
import { speechRuntimeName } from './runtime-manifest';
import { Speech } from './service';

interface SpeechPorts {
  dataPath: string;
  records: Pick<WindowRecords, 'get' | 'window' | 'hasRole' | 'focusedWindow' | 'send'>;
  dispatches: Pick<AgentDispatches, 'isAgentDriven'>;
  fileAccess: FileAccess;
  transforms: Pick<Transforms, 'probe'>;
  cipher: SecretCipher;
  /** Asks the person before an unfinished download goes to the Trash. */
  reviewDownload(owner: number, file: ReviewedFile): Promise<boolean>;
  emit(event: DesktopEvent): void;
}

/** Speech for the person's windows: its models, its runtime, and the providers it may send to. */
export function createDesktopSpeech(ports: SpeechPorts): { models: SpeechModels; speech: Speech } {
  const { dataPath, records, dispatches, fileAccess } = ports;
  const runtime = new SpeechRuntime(assetPath(speechRuntimeName()));
  const changed = () => ports.emit({ type: 'speech-changed' });
  const models = new SpeechModels(dataPath, undefined, undefined, () => runtime.status(), changed);
  const providers = new SpeechProviders(
    dataPath,
    new Credentials(
      path.join(dataPath, 'speech-private'),
      ports.cipher.encrypt,
      ports.cipher.decrypt,
    ),
    {
      changed,
      invalidated: (id) => speech.invalidateProvider(id),
      confirm: async (provider) => {
        const window = records.focusedWindow('settings');
        if (!window) throw new Error('Review audio access in the focused Settings window.');
        return askToSendRecordings(window, provider);
      },
    },
  );
  const speech: Speech = new Speech(
    dataPath,
    models,
    runtime,
    {
      settings: (owner) => records.hasRole(owner, 'settings'),
      human: (owner) => !!records.get(owner) && !dispatches.isAgentDriven(owner),
      foreground: (owner) => !!records.window(owner)?.isFocused(),
      microphone: () =>
        process.platform === 'darwin'
          ? systemPreferences.getMediaAccessStatus('microphone')
          : 'unknown',
      requestMicrophone: async () =>
        process.platform !== 'darwin' || systemPreferences.askForMediaAccess('microphone'),
      trashAttempt: (owner, id, forgetOnly) =>
        models.trashAttempt(id, (file) => ports.reviewDownload(owner, file), forgetOnly),
      chooseModel: async (owner) => {
        const window = records.window(owner);
        if (!window) throw new Error('The speech settings window closed.');
        return openOnce(fileAccess, window, {
          title: tr('Import a verified Whisper model'),
          filters: [{ name: tr('Whisper model'), extensions: ['bin'] }],
        });
      },
      event: (owner, event) => records.send(owner, { type: 'speech', event }),
      // without the port the service refuses a live transcript: the switch is the desktop's
      ...(liveInputEnabled()
        ? {
            live: (owner: number, event: SpeechLiveEvent) =>
              records.send(owner, { type: 'speech-live', event }),
          }
        : {}),
      changed,
    },
    providers,
    new RecordingTranscripts(models, runtime, {
      access: (file) => fileAccess.require([file]),
      probe: (file, signal) => ports.transforms.probe(file, signal),
      ffmpeg: assetPath(processorFolder, 'ffmpeg'),
      tell: (owner, event) => records.send(owner, { type: 'speech-recording', event }),
    }),
  );
  return { models, speech };
}
