import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Resource } from '../../domain/contracts';
import { displayLocation, remoteBaseName } from '../../domain/remote/location';
import { useCommandSource } from '../commands/context';
import type { CommandDefinition } from '../commands/registry';
import { PreviewHost } from '../previews/PreviewHost';
import { reportPreviewProblem } from '../previews/preview-problem';
import { activeWorkspace } from '../state/store';
import { Empty, Failure, Loading } from '../ui/primitives';
import { ServerState } from './ServerFolder';
import { serverOf, serverUsable, useServers } from './servers';

type Load =
  | { kind: 'reading'; key: string }
  | { kind: 'ready'; key: string; resource: Resource }
  | { kind: 'failed'; key: string; title: string; detail: string };

/** One read of the file: asked for under `requestID`, then held as `resource`. */
interface Held {
  key: string;
  requestID?: string;
  resource?: Resource;
}

const release = (held: Held | undefined) => {
  const id = held?.resource?.id ?? held?.requestID;
  if (id) {
    void window.viewer.release(id).catch(() => {});
  }
};

/** Why a file could not be read, in the plane's words; the server's own text is not shown. */
function problem(error: unknown): { title: string; detail: string } {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  const title = 'Can’t show this file';
  if (code === 'VIEWER_REMOTE_TOO_LARGE') {
    return { title: 'Too large to preview', detail: message || 'This file is too large.' };
  }
  if (code === 'ENOENT') {
    return { title, detail: 'It is no longer on the server.' };
  }
  if (code === 'VIEWER_REMOTE_DENIED') {
    return { title, detail: 'The server does not let this account read it.' };
  }
  if (code === 'VIEWER_REMOTE_NOT_A_FILE') {
    return { title, detail: 'It is not a regular file.' };
  }
  if (code === 'VIEWER_REMOTE_CHANGED') {
    return { title, detail: 'It changed on the server while Viewer read it.' };
  }
  reportPreviewProblem(error);
  return {
    title,
    detail: code?.startsWith('VIEWER_REMOTE_') && message ? message : 'The server did not send it.',
  };
}

/** What a server file's plane offers by name: reading it again, and its place as text. */
export function serverFileCommands(actions: {
  /** The plane these are for: a key's label asks every command by its name about any plane. */
  paneID: string;
  usable(): boolean;
  location(): string | undefined;
  refresh(): void;
}): CommandDefinition[] {
  return [
    {
      id: 'refresh',
      label: 'Refresh',
      group: 'Preview',
      icon: 'refresh',
      aliases: ['rf', 'read again'],
      servers: true,
      when: (context) => context.paneID === actions.paneID && actions.usable(),
      run: actions.refresh,
    },
    {
      id: 'copy-server-path',
      label: 'Copy Server Path',
      group: 'Preview',
      icon: 'copy',
      aliases: ['copy path'],
      servers: true,
      when: (context) => context.paneID === actions.paneID && !!actions.location(),
      run: async () => {
        await window.viewer.clipboardWriteText(actions.location()!);
      },
    },
  ];
}

/**
 * A file on a server, in a preview plane. It is read whole when the plane comes into view and held
 * in memory: nothing of it is written on this Mac, and nothing in the plane changes it. What was
 * read stays shown if the server goes away; **Refresh** reads it again.
 */
export function ServerPreview({
  path,
  paneID,
  active,
  interactive,
}: {
  path: string;
  paneID: string;
  active: boolean;
  interactive: boolean;
}): ReactNode {
  const servers = useServers();
  const snapshot = serverOf(path, servers.connections);
  const known = !!snapshot;
  const usable = serverUsable(snapshot?.state);
  const [attempt, setAttempt] = useState(0);
  const [activated, setActivated] = useState(active);
  useEffect(() => {
    if (active) setActivated(true);
  }, [active]);
  const key = `${path}\n${attempt}`;
  const [load, setLoad] = useState<Load>({ kind: 'reading', key });
  const held = useRef<Held | undefined>(undefined);
  useEffect(() => {
    if (!activated || !usable || held.current?.key === key) {
      return;
    }
    release(held.current);
    const mine: Held = { key, requestID: crypto.randomUUID() };
    held.current = mine;
    setLoad({ kind: 'reading', key });
    void window.viewer.resource(path, mine.requestID).then(
      (resource) => {
        if (held.current !== mine) {
          void window.viewer.release(resource.id).catch(() => {});
          return;
        }
        mine.requestID = undefined;
        mine.resource = resource;
        setLoad({ kind: 'ready', key, resource });
      },
      (error: unknown) => {
        if (held.current !== mine) {
          return;
        }
        // nothing is held: Try Again, or the server coming back, reads it once more
        held.current = undefined;
        setLoad({ kind: 'failed', key, ...problem(error) });
      },
    );
  }, [activated, usable, key, path]);
  // the plane closed, shows another file, or its server was removed: what was read is let go
  useEffect(
    () => () => {
      release(held.current);
      held.current = undefined;
    },
    [path, known],
  );
  const refresh = () => setAttempt((value) => value + 1);
  const location = snapshot ? displayLocation(path, snapshot.connection) : undefined;
  useCommandSource(
    `server-file:${paneID}`,
    {
      context: () => ({
        scope: 'preview',
        workspaceID: activeWorkspace().id,
        paneID,
        path,
        selection: [],
        clipboard: null,
        jobs: [],
      }),
      definitions: () =>
        serverFileCommands({ paneID, usable: () => usable, location: () => location, refresh }),
    },
    [paneID, path, usable, location],
  );
  const shown = load.key === key ? load : undefined;
  if (shown?.kind === 'ready' && known) {
    // no path of its own: the host reads the bytes it is given, and asks nothing of this Mac
    return (
      <PreviewHost
        resource={shown.resource}
        paneID={paneID}
        active={active}
        interactive={interactive}
      />
    );
  }
  if (!usable) {
    return <ServerState snapshot={snapshot} loaded={servers.loaded} />;
  }
  if (!activated) {
    return (
      <Empty
        icon="eye"
        title="Preview paused"
        detail="Bring this plane into view to read the file from the server."
      />
    );
  }
  if (shown?.kind === 'failed') {
    return <Failure title={shown.title} detail={shown.detail} onRetry={refresh} />;
  }
  return <Loading label={`Reading ${remoteBaseName(path)} from ${snapshot!.connection.name}…`} />;
}
