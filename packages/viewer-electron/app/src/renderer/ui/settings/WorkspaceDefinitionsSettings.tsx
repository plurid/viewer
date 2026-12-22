import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import type {
  DefinitionCatalog,
  ProjectManagerState,
  WorkspaceDefinitionFileRequest,
} from '@/domain/workspaces/definitions/schema';
import { errorText } from '@/renderer/ui/error-text';
import { Button, PathField, Row } from '@/renderer/ui/primitives';
import { projectManagerConsentText } from '@/renderer/ui/workspace/ProjectManagerOffer';
import { Disclosure } from '@/renderer/ui/Disclosure';
import { plural } from '@/domain/plural';

function sourceStatus(source: ProjectManagerState): string {
  if (source.state === 'undecided') return tr('Viewer hasn’t read the project list.');
  if (source.state === 'absent') return tr('VS Code Project Manager’s list was not found.');
  if (source.state === 'off') return tr('VS Code Project Manager is off.');
  if (source.state === 'needs-access')
    return tr('Allow access to read VS Code Project Manager’s list.');
  const counts =
    [
      plural(source.projects, 'VS Code project'),
      ...(source.missing
        ? [tr('{folders} missing', { folders: plural(source.missing, 'folder') })]
        : []),
      ...(source.disabled ? [tr('{count} disabled', { count: source.disabled })] : []),
      ...(source.remote ? [tr('{count} remote', { count: source.remote })] : []),
      ...(source.duplicateKeys ? [plural(source.duplicateKeys, 'duplicate key')] : []),
    ].join(', ') + '.';
  if (source.state === 'unreadable')
    return (
      tr('VS Code Project Manager’s list couldn’t be read.') +
      (source.projects ? tr(' Viewer keeps using the last list it read. {counts}', { counts }) : '')
    );
  return counts;
}

export function WorkspaceDefinitionsSettings() {
  const [catalog, setCatalog] = useState<DefinitionCatalog>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    const accept = (next: DefinitionCatalog) => {
      if (live)
        setCatalog((current) => (!current || next.revision >= current.revision ? next : current));
    };
    void window.viewer
      .workspaceDefinitionFile({ kind: 'catalog' })
      .then(accept)
      .catch((error) => {
        if (live) setMessage(errorText(error));
      });
    const stop = window.viewer.onEvent((event) => {
      if (event.type === 'workspace-definitions') accept(event.catalog);
    });
    return () => {
      live = false;
      stop();
    };
  }, []);
  const run = async (request: WorkspaceDefinitionFileRequest) => {
    setBusy(true);
    setMessage('');
    try {
      const next = await window.viewer.workspaceDefinitionFile(request);
      setCatalog(next);
      if (request.kind === 'validate') {
        const errors = next.diagnostics.filter((issue) => issue.level === 'error').length;
        setMessage(
          errors
            ? tr('{count} left. Fix the problems listed below.', { count: plural(errors, 'error') })
            : tr('No errors found.'),
        );
      }
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <h2>{tr('Workspace definitions')}</h2>
      <p className="settings-note">
        {tr(
          'Find a definition by name in Change Workspace…. Only workspaces you open join your list.',
        )}
      </p>
      {catalog && (
        <PathField
          className="configuration-path"
          path={catalog.file.path}
          onError={(error) => setMessage(errorText(error))}
        />
      )}
      <div className="settings-action-row">
        <Button variant="secondary" disabled={busy} onClick={() => void run({ kind: 'edit' })}>
          {tr('Open workspaces.jsonc')}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => void run({ kind: 'validate' })}>
          {tr('Validate')}
        </Button>
      </div>
      {catalog?.file.state === 'last-valid' && (
        <p className="settings-error" role="status">
          {tr('Viewer keeps using the last definitions it read until workspaces.jsonc is fixed.')}
        </p>
      )}
      {catalog && (
        <>
          <h3>{tr('VS Code Project Manager')}</h3>
          {(catalog.projectManager.enabled !== undefined ||
            catalog.projectManager.state !== 'absent') && (
            <Row
              label={tr('Use VS Code Project Manager projects')}
              detail={
                catalog.projectManager.state === 'undecided'
                  ? projectManagerConsentText
                  : tr('Viewer reads the list and never changes it.')
              }
              control={
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={tr('Use VS Code Project Manager projects')}
                  checked={catalog.projectManager.enabled === true}
                  disabled={busy}
                  onChange={(event) =>
                    void run({ kind: 'project-manager', enabled: event.target.checked })
                  }
                />
              }
            />
          )}
          <PathField
            path={catalog.projectManager.path}
            onError={(error) => setMessage(errorText(error))}
          />
          <p className="settings-note">{sourceStatus(catalog.projectManager)}</p>
          {catalog.projectManager.state === 'needs-access' && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void run({ kind: 'allow-source' })}
            >
              {tr('Allow Access…')}
            </Button>
          )}
          {!!catalog.diagnostics.length && (
            <Disclosure
              variant="compact"
              summary={tr('Diagnostics ({count})', { count: catalog.diagnostics.length })}
            >
              <ul className="settings-warnings">
                {catalog.diagnostics.map((problem, index) => (
                  <li key={index}>
                    {problem.source}
                    {problem.line ? `:${problem.line}` : ''}
                    {problem.key ? ` (${problem.key})` : ''}: {trMessage(problem.message)}
                  </li>
                ))}
              </ul>
            </Disclosure>
          )}
        </>
      )}
      {message && <p role="status">{trMessage(message)}</p>}
    </>
  );
}
