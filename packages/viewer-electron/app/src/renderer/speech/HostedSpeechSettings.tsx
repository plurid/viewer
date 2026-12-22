import { tr, trMessage } from '@/domain/language/text';
import { useState } from 'react';
import { useConfirmation } from '@/renderer/ui/settings/ConfirmAction';
import {
  newSpeechProvider,
  speechProviderKinds,
  speechProviderPresets,
  type SpeechProvider,
  type SpeechProviderKind,
  type SpeechProvidersSnapshot,
} from '@/domain/speech/providers';
import type { SpeechRequest } from '@/domain/speech/recognition';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';

function ProviderEditor({
  draft,
  busy,
  change,
  save,
  cancel,
}: {
  draft: SpeechProvider;
  busy: boolean;
  change(value: SpeechProvider): void;
  save(): void;
  cancel(): void;
}) {
  return (
    <form
      className="speech-provider-editor"
      aria-label={tr('Speech provider setup')}
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <fieldset disabled={busy}>
        <div className="settings-row">
          <span>{tr('Provider')}</span>
          <ChoiceButton
            label={tr('Speech provider type')}
            value={draft.kind}
            choices={speechProviderKinds.map((value) => ({
              value,
              label: speechProviderPresets[value].name,
            }))}
            disabled={busy}
            onChoose={(value) => {
              const kind = value as SpeechProviderKind,
                next = newSpeechProvider(kind, draft.id);
              change({
                ...next,
                name:
                  draft.name === speechProviderPresets[draft.kind].name ? next.name : draft.name,
              });
            }}
          />
        </div>
        {/* a short value: a row, its field at the shared edge; the address and model ID are long
            and take the whole row under their labels */}
        <label className="settings-row">
          <span>{tr('Name')}</span>
          <input
            aria-label={tr('Speech provider name')}
            value={draft.name}
            maxLength={200}
            required
            onChange={(event) => change({ ...draft, name: event.target.value })}
          />
        </label>
        <label className="field-label">
          {tr('API base URL')}
          <input
            aria-label={tr('Speech provider endpoint')}
            value={draft.endpoint}
            maxLength={4000}
            required
            type="url"
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => change({ ...draft, endpoint: event.target.value })}
          />
        </label>
        <label className="field-label">
          {tr('Model ID')}
          <input
            aria-label={tr('Speech provider model')}
            value={draft.model}
            maxLength={200}
            required
            spellCheck={false}
            onChange={(event) => change({ ...draft, model: event.target.value })}
          />
        </label>
        <p className="settings-note">{trMessage(speechProviderPresets[draft.kind].note)}</p>
        <div className="speech-model-actions">
          <button type="button" onClick={cancel}>
            {tr('Cancel')}
          </button>
          <button
            type="submit"
            className="primary"
            disabled={!draft.name.trim() || !draft.model.trim() || !draft.endpoint.trim()}
          >
            {tr('Save Provider')}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
export function HostedSpeechSettings({
  snapshot,
  selectedID,
  busy,
  select,
  request,
}: {
  snapshot: SpeechProvidersSnapshot;
  selectedID?: string;
  busy: boolean;
  select(id: string): void;
  request(request: SpeechRequest): Promise<boolean>;
}) {
  const [draft, setDraft] = useState<SpeechProvider>();
  const [key, setKey] = useState<{ id: string; value: string }>();
  const [checking, setChecking] = useState(false);
  const confirmation = useConfirmation();
  const selected = snapshot.providers.find((item) => item.id === selectedID);
  const save = async () => {
    if (!draft) return;
    if (!(await request({ kind: 'provider-save', provider: draft }))) return;
    setDraft(undefined);
    select(draft.id);
  };
  return (
    <section className="speech-hosted" aria-label={tr('Hosted speech providers')}>
      <h2>{tr('Hosted provider')}</h2>
      <p className="settings-note">{tr('Recordings are sent to this provider to transcribe.')}</p>
      <div className="settings-row">
        <span>{tr('Use provider')}</span>
        <ChoiceButton
          label={tr('Hosted speech provider')}
          value={selectedID ?? ''}
          placeholder={tr('Choose a provider')}
          disabled={busy || !!draft || !snapshot.providers.length}
          choices={snapshot.providers.map((provider) => ({
            value: provider.id,
            label: provider.name + ' · ' + provider.model,
          }))}
          onChoose={select}
        />
      </div>
      {!draft && (
        <button
          type="button"
          className="settings-reset"
          disabled={busy || snapshot.providers.length >= 8}
          onClick={() => setDraft(newSpeechProvider('meta', crypto.randomUUID()))}
        >
          {tr('Add Speech Provider')}
        </button>
      )}
      {!draft && snapshot.providers.length >= 8 && (
        <p className="settings-note">
          {tr('Viewer keeps up to 8 speech providers. Remove one first.')}
        </p>
      )}
      {draft ? (
        <ProviderEditor
          draft={draft}
          busy={busy}
          change={setDraft}
          cancel={() => setDraft(undefined)}
          save={() => void save().catch(() => {})}
        />
      ) : (
        selected && (
          <>
            <div className="speech-provider-summary">
              <strong>
                {selected.name} · {selected.model}
              </strong>
              <p>{selected.endpoint}</p>
              <div className="speech-model-actions">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    setDraft({
                      id: selected.id,
                      kind: selected.kind,
                      name: selected.name,
                      endpoint: selected.endpoint,
                      model: selected.model,
                    })
                  }
                >
                  {tr('Edit Provider')}
                </button>
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={() =>
                    confirmation.ask({
                      title: tr('Remove the speech provider “{name}”?', { name: selected.name }),
                      detail: tr(
                        'Its saved key and its permission to receive recordings go with it.',
                      ),
                      action: tr('Remove'),
                      run: () =>
                        void request({ kind: 'provider-remove', id: selected.id }).catch(() => {}),
                    })
                  }
                >
                  {tr('Remove Provider')}
                </button>
              </div>
            </div>
            <label className="field-label speech-provider-key">
              {tr('API key')}
              <input
                aria-label={tr('Speech provider API key')}
                type="password"
                autoComplete="off"
                spellCheck={false}
                maxLength={20000}
                value={key?.id === selected.id ? key.value : ''}
                placeholder={selected.hasKey ? tr('Saved') : tr('Enter API key')}
                disabled={busy}
                onChange={(event) => setKey({ id: selected.id, value: event.target.value })}
              />
            </label>
            <div className="speech-model-actions">
              <button
                type="button"
                disabled={busy || key?.id !== selected.id || !key.value.trim()}
                onClick={() =>
                  void request({ kind: 'provider-key', id: selected.id, key: key?.value ?? '' })
                    .then((saved) => {
                      if (saved) setKey(undefined);
                    })
                    .catch(() => {})
                }
              >
                {tr('Save Key')}
              </button>
              {selected.hasKey && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void request({ kind: 'provider-key', id: selected.id, key: '' }).catch(() => {})
                  }
                >
                  {tr('Clear Key')}
                </button>
              )}
            </div>
            <h3>{tr('Connection and model')}</h3>
            <p
              className={
                selected.check && !['available', 'unverified'].includes(selected.check.outcome)
                  ? 'error'
                  : 'settings-note'
              }
              role="status"
              aria-live="polite"
            >
              {checking
                ? tr('Checking the key and model…')
                : selected.check
                  ? `${selected.check.detail}${selected.check.httpStatus ? ` (HTTP ${selected.check.httpStatus})` : ''}`
                  : tr('Not checked yet. Check it before your first recording.')}
            </p>
            <div className="speech-model-actions">
              <button
                type="button"
                disabled={busy || !selected.hasKey}
                onClick={() => {
                  setChecking(true);
                  void request({ kind: 'provider-check', id: selected.id }).finally(() =>
                    setChecking(false),
                  );
                }}
              >
                {checking ? tr('Checking…') : tr('Check connection and model')}
              </button>
            </div>
            {!selected.hasKey && (
              <p className="settings-note">{tr('Save an API key above first.')}</p>
            )}
            <p className="settings-note">
              {tr(
                'Asks the provider about the model with your key and sends no audio. It doesn’t confirm transcription quality or remaining credit.',
              )}
            </p>
            <h3>{tr('Audio access')}</h3>
            <p className="settings-note" role="status">
              {selected.allowed
                ? tr('Recordings are allowed for this saved endpoint and model.')
                : tr('Recordings are not allowed yet.')}{' '}
              {tr(
                'Changing the endpoint or model turns this off and stops recordings in progress; a new endpoint needs its own key.',
              )}
            </p>
            <div className="speech-model-actions">
              <button
                type="button"
                disabled={busy || !selected.hasKey}
                onClick={() =>
                  void request({
                    kind: 'provider-consent',
                    id: selected.id,
                    allow: !selected.allowed,
                  }).catch(() => {})
                }
              >
                {selected.allowed ? tr('Revoke Audio Access') : tr('Allow Recordings…')}
              </button>
            </div>
          </>
        )
      )}
      {confirmation.dialog}
    </section>
  );
}
