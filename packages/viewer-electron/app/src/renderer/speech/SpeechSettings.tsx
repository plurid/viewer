import { trNodes } from '@/renderer/ui/tr-nodes';
import { tr, trMessage } from '@/domain/language/text';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SpeechModel } from '@/domain/speech/models';
import {
  speechLanguages,
  type SpeechPreferences,
  type SpeechRequest,
  type SpeechStatus,
} from '@/domain/speech/recognition';
import { errorText } from '@/renderer/ui/error-text';
import { DictationDialog } from './DictationDialog';
import { statusLabel } from '@/renderer/ui/status-labels';
import { Loading, tryAgainLabel } from '@/renderer/ui/primitives';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { defaultShortcuts, shortcutGlyphs } from '@/domain/preferences/shortcuts';
import { useMicrophones } from './devices';
import { formatBytes } from '@/domain/files/entries';
import './speech.css';
import { HostedSpeechSettings } from './HostedSpeechSettings';

const descriptions: Record<string, string> = {
  'whisper-tiny': tr(
    'Fastest and smallest. Best for short English phrases; other languages can need more corrections.',
  ),
  'whisper-base': tr('A small multilingual model for everyday dictation.'),
  'whisper-small': tr(
    'More accurate multilingual dictation. Uses more memory and takes longer to transcribe.',
  ),
};
// what macOS lets Viewer do with the microphone, and the way on when it says no
const microphoneAccess: Readonly<Record<SpeechStatus['microphone'], string>> = {
  'not-determined': 'macOS asks for the microphone the first time you record. Its names show then.',
  granted: tr('Viewer can use the microphone.'),
  denied: tr(
    'Viewer can’t use the microphone. Allow it in System Settings → Privacy & Security → Microphone.',
  ),
  restricted: tr('This Mac doesn’t allow apps to use the microphone.'),
  unknown: 'macOS asks for the microphone the first time you record.',
};
export function SpeechSettings({ shortcut = defaultShortcuts.dictate! }: { shortcut?: string }) {
  const [status, setStatus] = useState<SpeechStatus>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const microphones = useMicrophones(status?.microphone);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++sequence.current;
    try {
      const value = await window.viewer.speech({ kind: 'status' });
      if (id === sequence.current && value && 'models' in value) setStatus(value);
    } catch (error) {
      if (id === sequence.current) setError(errorText(error));
    }
  }, []);
  useEffect(() => {
    void refresh();
    const onFocus = () => {
      void refresh();
    };
    window.addEventListener('focus', onFocus);
    const stop = window.viewer.onEvent((event) => {
      if (event.type === 'speech-changed') {
        void refresh();
      }
    });
    const pending = sequence;
    return () => {
      pending.current++;
      window.removeEventListener('focus', onFocus);
      stop();
    };
  }, [refresh]);
  const request = async (request: SpeechRequest) => {
    setBusy(true);
    setError('');
    try {
      await window.viewer.speech(request);
      await refresh();
      return true;
    } catch (error) {
      setError(errorText(error));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const preference = (change: Partial<SpeechPreferences>) => {
    if (status)
      void request({
        kind: 'preferences',
        preferences: { ...status.preferences, ...change },
      }).catch(() => {});
  };
  if (!status)
    return error ? (
      <p className="error" role="alert">
        {trMessage(error)} <button onClick={() => void refresh()}>{tryAgainLabel}</button>
      </p>
    ) : (
      <Loading label={tr('Reading speech settings…')} />
    );
  const active = status.setup.filter((task) => task.state === 'running');
  const incomplete = status.models.records.filter(
    (record) => !record.available && record.status !== 'downloading',
  );
  const ready =
    status.preferences.backend === 'hosted'
      ? !!status.hosted?.providers.some(
          (provider) =>
            provider.id === status.preferences.providerID && provider.hasKey && provider.allowed,
        )
      : status.models.models.some((item) => item.selected && item.installed) &&
        status.models.runtime.recognitionAvailable;
  const model = (item: SpeechModel & { installed: boolean; selected: boolean }) => {
    const activeSelected = item.selected && item.installed;
    const record = status.models.records.findLast((record) => record.model === item.id);
    const task = active.find((task) => task.model === item.id);
    const latest = status.setup.findLast((task) => task.model === item.id);
    const failure = latest?.state === 'failed' ? latest : undefined;
    return (
      <section className="speech-model" key={item.id} aria-label={item.name}>
        <div className="speech-model-heading">
          <strong>
            {item.name}
            {item.id === 'whisper-small' ? tr(' · Recommended') : ''}
          </strong>
          <span>
            {formatBytes(item.bytes)} ·{' '}
            {activeSelected
              ? tr('Selected')
              : item.installed
                ? tr('Installed')
                : tr('Not installed')}
          </span>
        </div>
        <p className="settings-note">{descriptions[item.id]}</p>
        {task && (
          <>
            <progress
              aria-label={tr('Installing {name}', { name: item.name })}
              max={item.bytes}
              value={record?.received ?? 0}
            />
            <p className="settings-note" role="status">
              {record?.status === 'downloading'
                ? record.received < item.bytes
                  ? tr('Downloaded {formatBytes} of {formatBytes2}…', {
                      formatBytes: formatBytes(record.received),
                      formatBytes2: formatBytes(item.bytes),
                    })
                  : tr('Checking the download…')
                : tr('Preparing model…')}
            </p>
          </>
        )}
        {failure && !task && (
          <p className="error" role="alert">
            {trMessage(failure.message)}
          </p>
        )}
        <div className="speech-model-actions">
          {task ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void request({ kind: 'cancel-setup', id: task.id })}
            >
              {tr('Cancel Download')}
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={busy || activeSelected}
                onClick={() =>
                  void request({
                    kind: 'setup',
                    action: item.installed ? 'use' : 'install',
                    model: item.id,
                  })
                }
              >
                {activeSelected
                  ? tr('Selected')
                  : item.installed
                    ? tr('Use Model')
                    : tr('Download and Use')}
              </button>
              {!item.installed && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void request({ kind: 'setup', action: 'import', model: item.id })}
                >
                  {tr('Import Weights…')}
                </button>
              )}
            </>
          )}
        </div>
      </section>
    );
  };
  return (
    <>
      <p className="settings-note">
        {tr(
          'Ask Viewer by voice, or speak into notes and chat. Choose local recognition or a hosted provider. Your microphone opens only when you start a recording.',
        )}
      </p>
      <div className="settings-row">
        <span>{tr('Transcribe with')}</span>
        <ChoiceButton
          label={tr('Speech processing')}
          value={status.preferences.backend ?? 'local'}
          disabled={busy}
          choices={[
            { value: 'local', label: tr('Local Whisper') },
            { value: 'hosted', label: tr('Hosted provider') },
          ]}
          onChoose={(value) => preference({ backend: value as 'local' | 'hosted' })}
        />
      </div>
      {status.preferences.backend !== 'hosted' && !status.models.runtime.recognitionAvailable && (
        <p className="error" role="alert">
          {trMessage(status.models.runtime.reason)}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {trMessage(error)}
        </p>
      )}
      {status.preferences.backend === 'hosted' ? (
        <HostedSpeechSettings
          snapshot={status.hosted ?? { providers: [] }}
          selectedID={status.preferences.providerID}
          busy={busy}
          request={request}
          select={(providerID) => preference({ providerID })}
        />
      ) : (
        <>
          <h2>{tr('Local speech model')}</h2>
          <p className="settings-note">
            {tr(
              'Download a model once, or import its GGML file. Viewer checks its size and checksum. A canceled download can’t be used.',
            )}
          </p>
          {incomplete.length > 0 && (
            <section className="speech-incomplete" aria-label={tr('Unfinished downloads')}>
              <h3>{tr('Unfinished downloads')}</h3>
              <p className="settings-note">
                {tr('Review a file to make room. Installed models and import sources are kept.')}
              </p>
              {incomplete.map((record) => {
                const name =
                  status.models.models.find((item) => item.id === record.model)?.name ??
                  record.model;
                const forget = record.missing || record.changed;
                const label = record.missing
                  ? tr('Missing file')
                  : record.changed
                    ? tr('File changed')
                    : record.status === 'ready' || record.status === 'downloading'
                      ? tr('Unavailable')
                      : record.status === 'interrupted'
                        ? tr('Interrupted')
                        : statusLabel(record.status);
                return (
                  <div className="speech-model-heading" key={record.id}>
                    <span>
                      {name} · {label} · {formatBytes(record.received)}
                    </span>
                    <button
                      type="button"
                      title={record.file}
                      disabled={busy || !!active.length}
                      onClick={() =>
                        void request({
                          kind: forget ? 'forget-setup' : 'trash-setup',
                          id: record.id,
                        })
                      }
                    >
                      {forget ? tr('Forget Record') : tr('Move to Trash…')}
                    </button>
                  </div>
                );
              })}
            </section>
          )}
          {status.models.models.map(model)}
        </>
      )}
      <h2>{tr('Recording')}</h2>
      <div className="speech-preferences">
        <div className="settings-row">
          <span>{tr('Language')}</span>
          <ChoiceButton
            label={tr('Speech language')}
            value={status.preferences.language}
            disabled={busy}
            choices={speechLanguages.map(([value, label]) => ({
              value,
              // Settings' own language list keeps “English” as it is; here it is a name like the rest
              label: value === 'en' ? tr('English{language}', { language: '' }) : tr(label),
            }))}
            onChoose={(value) => preference({ language: value as SpeechPreferences['language'] })}
          />
        </div>
        <div className="settings-row">
          <span>{tr('Microphone')}</span>
          <ChoiceButton
            label={tr('Speech microphone')}
            value={status.preferences.microphone}
            disabled={busy}
            choices={[
              { value: '', label: tr('System default') },
              ...microphones
                .filter((item) => item.deviceId !== 'default' && item.deviceId)
                .map((item, index) => ({
                  value: item.deviceId,
                  label: item.label || tr('Microphone {value}', { value: index + 1 }),
                })),
              ...(status.preferences.microphone &&
              !microphones.some((item) => item.deviceId === status.preferences.microphone)
                ? [
                    {
                      value: status.preferences.microphone,
                      label: tr('Saved microphone · not connected'),
                    },
                  ]
                : []),
            ]}
            onChoose={(microphone) => preference({ microphone })}
          />
        </div>
      </div>
      <p className="settings-note">{microphoneAccess[status.microphone]}</p>
      <p className="settings-note">
        {shortcut ? (
          <>
            {trNodes(
              'Hold {key} in the workspace to ask Viewer by voice, and release it to transcribe. Viewer shows what it heard and what it will do.',
              { key: <kbd>{shortcutGlyphs(shortcut)}</kbd> },
            )}
          </>
        ) : (
          tr(
            'Choose a key for Ask Viewer by Voice… in Settings → Shortcuts, or use the microphone in the title bar.',
          )
        )}{' '}
        {tr('Each recording is limited to 60 seconds.')}
      </p>
      <button
        type="button"
        className="settings-reset"
        disabled={busy || !ready}
        onClick={() => setTesting(true)}
      >
        {tr('Test Microphone and Transcription')}
      </button>
      {!ready && (
        <p className="settings-note">
          {status.preferences.backend === 'hosted'
            ? tr('To test, choose a provider with a saved key and allowed recordings.')
            : tr('To test, download a speech model first.')}
        </p>
      )}
      {testing && (
        <DictationDialog
          destination={tr('Speech test · not saved')}
          useLabel={tr('Done')}
          onClose={() => {
            setTesting(false);
            void refresh();
          }}
          onUse={() => {}}
        />
      )}
    </>
  );
}
