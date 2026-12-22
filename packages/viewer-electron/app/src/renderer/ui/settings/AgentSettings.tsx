import { tr } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import { latestReplies } from '@/renderer/state/requests';
import { errorText } from '@/renderer/ui/error-text';
import type {
  AgentAccessRequest,
  AgentAccessState,
  AgentCapability,
} from '@/domain/agents/clients';
import { AgentClientSettings } from '@/renderer/ui/agents/AgentClients';
import { AgentGrants } from '@/renderer/ui/agents/AgentGrants';
import { CopyButton, IconButton, PathField } from '@/renderer/ui/primitives';
import { Disclosure } from '@/renderer/ui/Disclosure';
import type { SettingsEditor } from './editor';

/** What the shared connection may do; its navigation is always reviewed. */
const sharedCapabilities: [AgentCapability, string][] = [
  ['metadata', tr('Names, sizes, dates and available tools')],
  ['content', tr('Search document text and run actions that read it')],
  ['navigation', tr('Propose opening folders and files, for your review')],
  ['propose', tr('Propose commands and changes, for your review')],
  ['terminal-read', tr('Read terminal output, where granted')],
];

/** Named agent clients, and the shared connection with its folders and MCP configuration. */
export function AgentSettings({ editor }: { editor: SettingsEditor }) {
  const { snapshot, error: setError } = editor;
  const settings = snapshot.settings;
  const [agentConfig, setAgentConfig] = useState('');
  // The switch and folders are the person's approval, kept by the desktop: config.jsonc only
  // narrows them, so what it asks for beyond them waits here.
  const [access, setAccess] = useState<AgentAccessState>();
  // a slow state read must not undo a change made after it
  const [request] = useState(latestReplies);
  const change = (wanted: AgentAccessRequest) =>
    request(window.viewer.agentAccess(wanted), setAccess, (error) => setError(errorText(error)));
  useEffect(() => {
    request(window.viewer.agentAccess({ kind: 'state' }), setAccess, (error) =>
      setError(errorText(error)),
    );
  }, [snapshot.revision, setError, request]);
  return (
    <>
      <label className="settings-row">
        <span>
          {tr('Allow local agent clients')}
          <small>{tr('A system dialog asks you to confirm.')}</small>
        </span>
        <input
          type="checkbox"
          checked={!!access?.enabled}
          disabled={!access}
          onChange={(event) => change({ kind: 'enable', enabled: event.target.checked })}
        />
      </label>
      {access?.requiresReapproval && (
        <p className="settings-note" role="status">
          {tr(
            'This update needs you to confirm agent access again. Turn it on to review its folders and permissions. Agents stay paused until then; your clients and keys are kept.',
          )}
        </p>
      )}
      {access?.pending.enable && (
        <p className="settings-note">
          {tr('config.jsonc turns agents on; they stay off until you allow it here.')}
        </p>
      )}
      <AgentClientSettings settings={settings} enabled={!!access?.enabled} />
      <Disclosure variant="row" summary={tr('Shared connection')}>
        <p className="settings-note">
          {tr(
            'Any local MCP client can read the folders below and suggest changes for your review.',
          )}
        </p>
        <h2>{tr('Authorized folders')}</h2>
        {access?.roots.map((root) => (
          <div className="settings-location" key={root}>
            <PathField path={root} onError={(error) => setError(errorText(error))} />
            <IconButton
              icon="close"
              label={tr('Remove agent folder access')}
              onClick={() => change({ kind: 'remove-folder', root })}
            />
          </div>
        ))}
        {access?.pending.roots.map((root) => (
          <div className="settings-location" key={root}>
            <span>
              <PathField path={root} onError={(error) => setError(errorText(error))} />
              <small>{tr('Requested in config.jsonc')}</small>
            </span>
            <button onClick={() => change({ kind: 'allow', roots: [root] })}>{tr('Allow…')}</button>
          </div>
        ))}
        <div className="settings-actions">
          <button disabled={!access} onClick={() => change({ kind: 'add-folder' })}>
            {tr('Authorize Folder…')}
          </button>
        </div>
        <h2>{tr('What the connection may do')}</h2>
        {access && !access.capabilities.length && (
          <p className="settings-note" role="status">
            {tr(
              'The shared connection can do nothing yet. Choose what it may do below; each client keeps its own choices.',
            )}
          </p>
        )}
        {sharedCapabilities.map(([capability, label]) => (
          <label className="settings-row" key={capability}>
            <span>{label}</span>
            <input
              type="checkbox"
              checked={!!access?.capabilities.includes(capability)}
              disabled={!access}
              onChange={(event) =>
                access &&
                change({
                  kind: 'capabilities',
                  capabilities: event.target.checked
                    ? [...access.capabilities, capability]
                    : access.capabilities.filter((item) => item !== capability),
                })
              }
            />
          </label>
        ))}
        {/* a new token revokes the connection's grants: the list is read again after it */}
        <AgentGrants key={agentConfig} settings={settings} roots={access?.roots ?? []} />
        <h2>{tr('Connect a client')}</h2>
        <p className="settings-note">
          {tr(
            'Keep Viewer open to review what agents ask for. Each new configuration has a new key: it disconnects the previous one and revokes this connection’s terminal grants.',
          )}
        </p>
        <div className="settings-actions">
          <button
            disabled={!access?.enabled || !access.roots.length}
            onClick={() => {
              void window.viewer
                .agentToken()
                .then(setAgentConfig)
                .catch((error) => setError(error.message));
            }}
          >
            {tr('Generate MCP Configuration')}
          </button>
        </div>
        {!access?.enabled ? (
          <p className="settings-note">{tr('Turn on Allow local agent clients above first.')}</p>
        ) : (
          !access.roots.length && <p className="settings-note">{tr('Authorize a folder first.')}</p>
        )}
        {agentConfig && (
          <CopyButton copy={{ text: agentConfig }} label={tr('Copy')} appearance="text" />
        )}
        {agentConfig && (
          <textarea
            className="agent-configuration"
            aria-label={tr('MCP configuration')}
            readOnly
            rows={10}
            value={agentConfig}
            onFocus={(event) => event.target.select()}
          />
        )}
      </Disclosure>
    </>
  );
}
