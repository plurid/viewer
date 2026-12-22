import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { remoteConnection } from '@/domain/remote/connections';
import type { RemoteConnection } from '@/domain/remote/connections';
import type { RemoteConnectionSnapshot } from '@/domain/remote/contracts';
import type { ServerSettingsTarget } from '@/domain/remote/settings-focus';
import { Disclosure } from '@/renderer/ui/Disclosure';
import { serverStateLabels } from '@/renderer/remote/ServersGroup';
import {
  serverAddress,
  serverConnecting,
  serverRequest,
  serverUsable,
  useServers,
} from '@/renderer/remote/servers';
import { useConfirmation } from './ConfirmAction';
import './server-settings.css';

interface Draft {
  name: string;
  host: string;
  user: string;
  port: string;
  identityFile: string;
  jump: string;
  startPath: string;
}

const emptyDraft: Draft = {
  name: '',
  host: '',
  user: '',
  port: '',
  identityFile: '',
  jump: '',
  startPath: '',
};

const draftOf = (connection: RemoteConnection): Draft => ({
  name: connection.name,
  host: connection.host,
  user: connection.user ?? '',
  port: connection.port === undefined ? '' : String(connection.port),
  identityFile: connection.identityFile ?? '',
  jump: (connection.jump ?? []).join(', '),
  startPath: connection.startPath ?? '',
});

/** What is wrong with a field, as the person would fix it. */
const problems: Record<string, string> = {
  name: 'Enter a name for the server, up to 200 characters.',
  host: tr('Enter the server’s host name or address, without spaces.'),
  user: 'A user name has letters, digits, dots, hyphens and underscores.',
  port: 'A port is a number from 1 to 65535.',
  identityFile: tr('Give the key file with its full path, such as /Users/you/.ssh/id_ed25519.'),
  jump: tr(
    'Write each jump host as host, user@host or host:port, separated by commas. At most three.',
  ),
  startPath: tr('The start folder is a full path on the server, such as /srv/site.'),
};

const newID = () => crypto.randomUUID().replaceAll('-', '').slice(0, 12);

/** The record a draft makes, or the field that needs fixing. */
export function serverRecord(
  draft: Draft,
  existing: RemoteConnection | undefined,
  others: readonly RemoteConnection[],
): { connection: RemoteConnection } | { field: keyof Draft; message: string } {
  const text = (value: string) => value.trim();
  const port = text(draft.port);
  if (port && !/^\d{1,5}$/.test(port)) {
    return { field: 'port', message: problems.port! };
  }
  const jump = draft.jump
    .split(',')
    .map(text)
    .filter((item) => item);
  const candidate = {
    id: existing?.id ?? newID(),
    name: text(draft.name),
    host: text(draft.host),
    ...(text(draft.user) ? { user: text(draft.user) } : {}),
    ...(port ? { port: Number(port) } : {}),
    ...(jump.length ? { jump } : {}),
    ...(text(draft.identityFile) ? { identityFile: text(draft.identityFile) } : {}),
    ...(text(draft.startPath) ? { startPath: text(draft.startPath) } : {}),
    autoConnect: existing?.autoConnect ?? false,
    sshConfig: existing?.sshConfig ?? 'not-asked',
  };
  const parsed = remoteConnection.safeParse(candidate);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? 'host') as keyof Draft;
    return { field, message: problems[field] ?? tr('Check this server’s details.') };
  }
  if (others.some((item) => item.id !== parsed.data.id && item.name === parsed.data.name)) {
    return { field: 'name', message: tr('Another server already has this name.') };
  }
  return { connection: parsed.data };
}

function ServerForm({
  existing,
  others,
  onSaved,
  onCancel,
}: {
  existing?: RemoteConnection;
  others: readonly RemoteConnection[];
  onSaved(): void;
  onCancel?(): void;
}) {
  const [draft, setDraft] = useState<Draft>(existing ? draftOf(existing) : emptyDraft);
  const [problem, setProblem] = useState<{ field?: keyof Draft; message: string }>();
  const [saving, setSaving] = useState(false);
  const problemID = useId();
  const changed = !existing || JSON.stringify(draft) !== JSON.stringify(draftOf(existing));
  const field = (
    key: keyof Draft,
    label: string,
    hint: string | undefined,
    placeholder: string | undefined,
  ) => (
    <label className="settings-row">
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <input
        aria-label={label}
        aria-invalid={problem?.field === key || undefined}
        aria-describedby={problem?.field === key ? problemID : undefined}
        value={draft[key]}
        placeholder={placeholder}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        onChange={(event) => {
          setDraft({ ...draft, [key]: event.target.value });
          if (problem?.field === key) setProblem(undefined);
        }}
      />
    </label>
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const record = serverRecord(draft, existing, others);
    if ('field' in record) {
      setProblem(record);
      return;
    }
    setSaving(true);
    setProblem(undefined);
    serverRequest({ type: 'save', connection: record.connection })
      .then(onSaved, (error: Error) => setProblem({ message: error.message }))
      .finally(() => setSaving(false));
  };
  return (
    <form
      className="server-form"
      aria-label={existing ? tr('{name} details', { name: existing.name }) : tr('New server')}
      onSubmit={submit}
      noValidate
    >
      {field('name', tr('Name'), tr('How Viewer lists the server.'), tr('Build box'))}
      {field(
        'host',
        tr('Host'),
        tr('A host name, an address, or a Host from ~/.ssh/config.'),
        undefined,
      )}
      {field('user', tr('User'), tr('Empty uses the name ssh would use in Terminal.'), undefined)}
      {field('port', tr('Port'), undefined, '22')}
      {field(
        'identityFile',
        tr('Key file'),
        tr('Empty lets ssh choose a key, as in Terminal.'),
        undefined,
      )}
      {field(
        'jump',
        tr('Jump hosts'),
        tr('Servers to connect through, in order, separated by commas.'),
        undefined,
      )}
      {field(
        'startPath',
        tr('Start folder'),
        tr('Empty starts in the folder the server opens.'),
        undefined,
      )}
      {problem && (
        <p className="settings-error" role="alert" id={problemID}>
          {trMessage(problem.message)}
        </p>
      )}
      <div className="settings-actions">
        {onCancel && (
          <button type="button" onClick={onCancel}>
            {tr('Cancel')}
          </button>
        )}
        <button type="submit" className="primary" disabled={saving || !changed}>
          {existing ? tr('Save Changes') : tr('Add Server')}
        </button>
      </div>
    </form>
  );
}

function SavedServer({
  snapshot,
  others,
  target,
  onShown,
  onRemove,
}: {
  snapshot: RemoteConnectionSnapshot;
  others: readonly RemoteConnection[];
  /** Settings was opened at this server: its row opens, in view. */
  target?: ServerSettingsTarget;
  /** The target was followed: it is not followed again when the page is left and shown again. */
  onShown?(): void;
  onRemove(): void;
}) {
  const [problem, setProblem] = useState('');
  const [open, setOpen] = useState(false);
  const row = useId();
  const live = useRef({ onRemove, onShown });
  live.current = { onRemove, onShown };
  useEffect(() => {
    if (!target) return;
    setOpen(true);
    document.getElementById(row)?.scrollIntoView?.({ block: 'nearest' });
    if (target.remove) live.current.onRemove();
    live.current.onShown?.();
  }, [target, row]);
  const { id } = snapshot.connection;
  const active = serverUsable(snapshot.state) || serverConnecting(snapshot.state);
  const ask = (type: 'connect' | 'disconnect') => {
    setProblem('');
    serverRequest({ type, id }).catch((error: Error) => setProblem(error.message));
  };
  return (
    <Disclosure
      variant="row"
      className="settings-recipe"
      id={row}
      open={open}
      onOpenChange={setOpen}
      summary={snapshot.connection.name}
      meta={
        <span className="server-settings-state">
          {serverAddress(snapshot)} · {serverStateLabels[snapshot.state]}
        </span>
      }
    >
      <ServerForm existing={snapshot.connection} others={others} onSaved={() => {}} />
      {problem && (
        <p className="settings-error" role="alert">
          {trMessage(problem)}
        </p>
      )}
      <div className="settings-actions">
        <button type="button" onClick={() => ask(active ? 'disconnect' : 'connect')}>
          {active ? tr('Disconnect') : tr('Connect')}
        </button>
        <button type="button" className="danger" onClick={onRemove}>
          {tr('Remove Server…')}
        </button>
      </div>
    </Disclosure>
  );
}

/**
 * Settings → Servers: the servers Viewer connects to over SSH. Only this window may save or remove
 * one; a files window can connect to them and browse.
 */
export function ServerSettings({
  error,
  target,
  onShown,
}: {
  error(message: string): void;
  /** The server a command opened Settings at, until its row has been shown. */
  target?: ServerSettingsTarget;
  onShown?(): void;
}) {
  const servers = useServers();
  const confirmation = useConfirmation();
  const [adding, setAdding] = useState(false);
  const records = servers.connections.map((item) => item.connection);
  return (
    <>
      <p className="settings-note">
        {tr(
          'Viewer connects with the Mac’s own ssh, so the keys, agents and options in ~/.ssh work as they do in Terminal. It keeps no passwords: it asks when it connects. A saved server shows under Servers in the sidebar of a files plane.',
        )}
      </p>
      {servers.loaded && !servers.connections.length && !adding && (
        <p className="settings-note">{tr('No servers yet.')}</p>
      )}
      {servers.connections.map((snapshot) => (
        <SavedServer
          key={snapshot.connection.id}
          snapshot={snapshot}
          others={records}
          target={target?.id === snapshot.connection.id ? target : undefined}
          onShown={onShown}
          onRemove={() =>
            confirmation.ask({
              title: tr('Remove “{name}”?', { name: snapshot.connection.name }),
              detail: tr(
                'Viewer forgets this server and disconnects from it. Nothing on the server changes.',
              ),
              action: tr('Remove'),
              run: () => {
                serverRequest({ type: 'remove', id: snapshot.connection.id }).catch(
                  (failure: Error) => error(failure.message),
                );
              },
            })
          }
        />
      ))}
      {adding ? (
        <>
          <h2>{tr('New server')}</h2>
          <ServerForm
            others={records}
            onSaved={() => setAdding(false)}
            onCancel={() => setAdding(false)}
          />
        </>
      ) : (
        <div className="settings-actions">
          <button type="button" onClick={() => setAdding(true)}>
            {tr('Add Server…')}
          </button>
        </div>
      )}
      {confirmation.dialog}
    </>
  );
}
