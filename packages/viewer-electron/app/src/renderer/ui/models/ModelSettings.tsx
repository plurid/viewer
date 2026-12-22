import { tr, trMessage } from '@/domain/language/text';
import { ReconstructionSettings } from './ReconstructionSettings';
import { useRef, useState } from 'react';
import type { ModelProvider, SettingsSnapshot } from '@/domain/services';
import {
  newModelProvider,
  providerKinds,
  providerPresets,
  qwenEndpoints,
  reasoningEffortLabels,
  type ProviderKind,
  type ReasoningEffort,
} from '@/domain/models/providers';
import type { SettingsChange } from '@/renderer/ui/settings/settings-edits';
import { Field } from '@/renderer/ui/settings/SettingField';
import { IconButton } from '@/renderer/ui/primitives';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { referencesTo } from '@/domain/automation/references';
import { ProviderDataPermission } from './ModelDataPermission';
import { ProviderCheck } from './ProviderCheck';
import { Disclosure } from '@/renderer/ui/Disclosure';
import { plural } from '@/domain/plural';

interface ConnectionResult {
  identity: string;
  message: string;
  connected: boolean;
}
const connectionIdentity = (provider: ModelProvider) =>
  JSON.stringify([provider.kind, provider.endpoint, provider.model]);

export function ModelSettings({
  snapshot,
  save,
  error,
}: {
  snapshot: SettingsSnapshot;
  save(change: SettingsChange): void;
  error(message: string): void;
}) {
  const [kind, setKind] = useState<ProviderKind>('openai');
  const [adding, setAdding] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(
    snapshot.settings.providers[0]?.id ?? null,
  );
  const [models, setModels] = useState<Record<string, string[]>>({});
  const [connections, setConnections] = useState<Record<string, ConnectionResult>>({});
  const [loading, setLoading] = useState<Record<string, boolean>>({});
  const [savingKey, setSavingKey] = useState<Record<string, boolean>>({});
  const currentProviders = useRef(snapshot.settings.providers);
  currentProviders.current = snapshot.settings.providers;
  const requests = useRef(new Map<string, number>());
  const patch = (id: string, values: Partial<ModelProvider>) =>
    save((current) => [
      {
        path: 'settings.providers',
        value: current.settings.providers.map((provider) =>
          provider.id === id ? { ...provider, ...values } : provider,
        ),
      },
    ]);
  /** Sets a provider's reasoning effort, or leaves it out for the API's own. */
  const setEffort = (id: string, effort: ReasoningEffort | undefined) =>
    save((current) => [
      {
        path: 'settings.providers',
        value: current.settings.providers.map((provider) => {
          if (provider.id !== id) return provider;
          const { effort: _effort, ...rest } = provider;
          return effort ? { ...rest, effort } : rest;
        }),
      },
    ]);
  /** Sets the SAM model a local server also answers, or leaves it out: then it does not outline. */
  const setSegmentation = (id: string, model: string) =>
    save((current) => [
      {
        path: 'settings.providers',
        value: current.settings.providers.map((provider) => {
          if (provider.id !== id) return provider;
          const { segmentation: _segmentation, ...rest } = provider;
          return model.trim() ? { ...rest, segmentation: model.trim() } : rest;
        }),
      },
    ]);
  const credential = (id: string, key: string) => {
    requests.current.set(id, (requests.current.get(id) ?? 0) + 1);
    setConnections((previous) =>
      Object.fromEntries(Object.entries(previous).filter(([key]) => key !== id)),
    );
    setSavingKey((previous) => ({ ...previous, [id]: true }));
    void window.viewer
      .providerCredential(id, key)
      .catch((value) => error(value.message))
      .finally(() => setSavingKey((previous) => ({ ...previous, [id]: false })));
  };
  const selectedDefault =
    snapshot.settings.providers.find(
      (provider) => provider.id === snapshot.settings.prompts.providerID,
    ) ?? snapshot.settings.providers[0];
  return (
    <>
      <ReconstructionSettings snapshot={snapshot} error={error} />
      <div className="models-introduction">
        <p className="settings-note">
          {tr('Manage the models you use for Ask Viewer and actions.')}
        </p>
        <button onClick={() => setAdding((value) => !value)} aria-expanded={adding}>
          {tr('Add Model')}
        </button>
      </div>
      {snapshot.settings.providers.length > 0 && (
        // `>` in the palette: which model turns words into a command line
        <div className="settings-row">
          <span>
            {tr('Default for Ask Viewer')}
            <small>
              {selectedDefault?.name} ·{' '}
              {selectedDefault?.model || tr('Choose a model to finish setup')}
            </small>
          </span>
          <ChoiceButton
            label={tr('Default model for Ask Viewer')}
            value={
              snapshot.settings.providers.some(
                (provider) => provider.id === snapshot.settings.prompts.providerID,
              )
                ? snapshot.settings.prompts.providerID
                : snapshot.settings.providers[0]!.id
            }
            choices={snapshot.settings.providers.map((provider) => ({
              value: provider.id,
              label: `${provider.name} · ${provider.model || 'no model'}`,
            }))}
            onChoose={(providerID) =>
              save(() => [{ path: 'settings.prompts', value: { providerID } }])
            }
          />
        </div>
      )}
      {adding && (
        <div className="settings-actions settings-provider-add" aria-label={tr('Add a model')}>
          <ChoiceButton
            label={tr('New model provider')}
            value={kind}
            choices={providerKinds.map((kind) => ({
              value: kind,
              label: providerPresets[kind].name,
            }))}
            onChoose={(kind) => setKind(kind as ProviderKind)}
          />
          <button
            onClick={() => {
              const provider = newModelProvider(kind, crypto.randomUUID());
              save((current) => [
                { path: 'settings.providers', value: [...current.settings.providers, provider] },
              ]);
              setExpanded(provider.id);
              setAdding(false);
            }}
          >
            {tr('Set Up Model')}
          </button>
        </div>
      )}
      {!snapshot.settings.providers.length && !adding && (
        <p className="settings-note">
          {tr('No models added. Add a model to connect your provider and choose a model ID.')}
        </p>
      )}
      <datalist id="qwen-endpoints">
        {qwenEndpoints.map((item) => (
          <option key={item.endpoint} value={item.endpoint}>
            {item.label}
          </option>
        ))}
      </datalist>
      {snapshot.settings.providers.map((provider) => {
        const preset = providerPresets[provider.kind];
        const choices = [
          ...new Set([...(models[provider.id] ?? []), ...(preset.suggestedModels ?? [])]),
        ];
        const connection = connections[provider.id];
        const currentConnection =
          connection?.identity === connectionIdentity(provider) ? connection : undefined;
        const status = savingKey[provider.id]
          ? tr('Saving key…')
          : loading[provider.id]
            ? tr('Loading models…')
            : (currentConnection?.message ??
              (!provider.model
                ? tr('Choose a model')
                : !snapshot.credentials.includes(provider.id) && provider.kind !== 'local'
                  ? tr('API key needed')
                  : tr('Set up · not checked')));
        return (
          <Disclosure
            variant="row"
            className="settings-editor settings-provider"
            summaryClassName="model-summary"
            key={provider.id}
            data-provider-kind={provider.kind}
            open={expanded === provider.id}
            onOpenChange={(open) =>
              setExpanded((current) =>
                open ? provider.id : current === provider.id ? null : current,
              )
            }
            summary={
              <>
                <span className="model-identity">
                  <strong>{provider.name}</strong>
                  <span>{provider.model || tr('No model selected')}</span>
                </span>
                <span
                  className="model-status"
                  data-connected={currentConnection?.connected || undefined}
                  title={status}
                >
                  {status}
                </span>
                {selectedDefault?.id === provider.id && (
                  <span className="model-default">{tr('Default for Ask')}</span>
                )}
              </>
            }
          >
            <div className="model-editor-body">
              <div className="settings-editor-heading">
                <h2>{tr('Model setup')}</h2>
                <IconButton
                  icon="close"
                  label={
                    referencesTo(snapshot.settings, 'provider', provider.id).length
                      ? tr('{name} is used by {referencesTo}: change them to remove it', {
                          name: provider.name,
                          referencesTo: referencesTo(
                            snapshot.settings,
                            'provider',
                            provider.id,
                          ).join(', '),
                        })
                      : tr('Remove {name}', { name: provider.name })
                  }
                  disabled={!!referencesTo(snapshot.settings, 'provider', provider.id).length}
                  onClick={() => {
                    if (snapshot.credentials.includes(provider.id)) credential(provider.id, '');
                    save((current) => [
                      {
                        path: 'settings.providers',
                        value: current.settings.providers.filter((item) => item.id !== provider.id),
                      },
                    ]);
                  }}
                />
              </div>
              {preset.note && <p className="settings-note">{trMessage(preset.note)}</p>}
              <label className="model-field-row">
                {tr('Name')}
                <Field
                  label={tr('Provider name')}
                  value={provider.name}
                  save={(name) => patch(provider.id, { name })}
                />
              </label>
              <Disclosure
                variant="compact"
                className="model-advanced"
                summary={tr('Provider address')}
              >
                <label className="model-address-field">
                  {tr('Endpoint')}
                  <Field
                    label={tr('Provider endpoint')}
                    value={provider.endpoint}
                    list={provider.kind === 'qwen' ? 'qwen-endpoints' : undefined}
                    readOnly={!['local', 'qwen'].includes(provider.kind)}
                    save={(endpoint) => patch(provider.id, { endpoint })}
                  />
                </label>
              </Disclosure>
              <label className="model-field-row">
                {tr('API key')}
                <input
                  type="password"
                  aria-label={tr('API key')}
                  autoComplete="off"
                  placeholder={
                    snapshot.credentials.includes(provider.id)
                      ? tr('Saved')
                      : provider.kind === 'local'
                        ? tr('Optional for local servers')
                        : tr('Paste your {name} API key', { name: preset.name })
                  }
                  onBlur={(event) => {
                    const key = event.target.value;
                    if (key) {
                      event.target.value = '';
                      credential(provider.id, key);
                    }
                  }}
                />
              </label>
              <label className="model-field-wide">
                {tr('Model')}
                <Field
                  label={tr('Model')}
                  value={provider.model}
                  list={'models-' + provider.id}
                  placeholder={preset.suggestedModels?.[0] ?? tr('Enter a model ID or load models')}
                  save={(model) => patch(provider.id, { model })}
                />
                <datalist id={'models-' + provider.id}>
                  {choices.map((model) => (
                    <option key={model} value={model} />
                  ))}
                </datalist>
              </label>
              {provider.kind === 'local' && (
                <label className="model-field-wide">
                  {tr('Outlines with SAM')}
                  <Field
                    label={tr('Outlines with SAM')}
                    value={provider.segmentation ?? ''}
                    placeholder={tr('sam-3.1, when this server also runs SAM')}
                    save={(model) => setSegmentation(provider.id, model)}
                  />
                </label>
              )}
              {preset.efforts && (
                <label className="model-field-row">
                  {tr('Reasoning effort')}
                  <ChoiceButton
                    label={tr('Reasoning effort')}
                    value={provider.effort ?? ''}
                    choices={[
                      { value: '', label: tr('Provider default') },
                      ...preset.efforts.map((effort) => ({
                        value: effort,
                        label: tr(reasoningEffortLabels[effort]),
                      })),
                    ]}
                    onChoose={(effort) =>
                      setEffort(provider.id, (effort || undefined) as ReasoningEffort | undefined)
                    }
                  />
                </label>
              )}
              <div className="settings-actions">
                {!preset.suggestedModels && (
                  <button
                    disabled={loading[provider.id] || savingKey[provider.id]}
                    onClick={() => {
                      error('');
                      const request = (requests.current.get(provider.id) ?? 0) + 1;
                      requests.current.set(provider.id, request);
                      const current = () =>
                        requests.current.get(provider.id) === request &&
                        currentProviders.current.some(
                          (value) =>
                            value.id === provider.id &&
                            connectionIdentity(value) === connectionIdentity(provider),
                        );
                      setLoading((previous) => ({ ...previous, [provider.id]: true }));
                      void window.viewer
                        .providerModels(provider.id)
                        .then((values) => {
                          if (!current()) return;
                          setModels((previous) => ({ ...previous, [provider.id]: values }));
                          setConnections((previous) => ({
                            ...previous,
                            [provider.id]: {
                              identity: connectionIdentity(provider),
                              connected: true,
                              message: tr('Connected · {count}', {
                                count: plural(values.length, 'model'),
                              }),
                            },
                          }));
                          if (!values.length)
                            error(
                              tr(
                                'Connected, but the provider listed no models Viewer can use. Type a model ID instead.',
                              ),
                            );
                        })
                        .catch((value: Error) => {
                          if (!current()) return;
                          setConnections((previous) => ({
                            ...previous,
                            [provider.id]: {
                              identity: connectionIdentity(provider),
                              connected: false,
                              message: tr('Couldn’t connect'),
                            },
                          }));
                          error(value.message);
                        })
                        .finally(() =>
                          setLoading((previous) => ({ ...previous, [provider.id]: false })),
                        );
                    }}
                  >
                    {tr('Load Models')}
                  </button>
                )}
                {snapshot.credentials.includes(provider.id) && (
                  <button
                    disabled={savingKey[provider.id]}
                    onClick={() => credential(provider.id, '')}
                  >
                    {tr('Clear Key')}
                  </button>
                )}
                {selectedDefault?.id !== provider.id && (
                  <button
                    onClick={() =>
                      save(() => [{ path: 'settings.prompts', value: { providerID: provider.id } }])
                    }
                  >
                    {tr('Use for Ask Viewer')}
                  </button>
                )}
              </div>
              {/* one status line that keeps its height, so the fields under it never jump */}
              <p className="settings-note model-load-status" role="status">
                {savingKey[provider.id]
                  ? tr('Saving key…')
                  : loading[provider.id]
                    ? tr('Loading models…')
                    : models[provider.id]?.length
                      ? tr('{count} loaded. Choose one in Model above.', {
                          count: plural(models[provider.id]!.length, 'model'),
                        })
                      : ''}
              </p>
              {provider.kind === 'gemini' && (
                <Disclosure
                  variant="compact"
                  className="model-advanced"
                  summary={tr('Test model compatibility')}
                >
                  <ProviderCheck
                    key={JSON.stringify([provider.id, provider.endpoint, provider.model])}
                    providerID={provider.id}
                    onError={error}
                  />
                </Disclosure>
              )}
              <ProviderDataPermission
                key={provider.id + provider.endpoint}
                provider={provider}
                error={error}
              />
            </div>
          </Disclosure>
        );
      })}
    </>
  );
}
