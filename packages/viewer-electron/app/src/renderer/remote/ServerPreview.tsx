import { tr } from '@/domain/language/text';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import type { Resource } from '@/domain/contracts';
import { renamedTo } from '@/domain/remote/follow';
import { displayLocation, remoteBaseName } from '@/domain/remote/location';
import { useCommandSource } from '@/renderer/commands/context';
import type { CommandDefinition } from '@/renderer/commands/registry';
import { PreviewHost } from '@/renderer/previews/PreviewHost';
import { reportPreviewProblem } from '@/renderer/previews/preview-problem';
import { activeWorkspace, getState } from '@/renderer/state/store';
import { Empty, Failure, Loading } from '@/renderer/ui/primitives';
import { finishedJobs, renamedEntry, serverFileGone, useServerFileFollow } from './follow';
import { ServerCopy, useServerCopy } from './ServerCopy';
import { ServerState } from './ServerState';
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
  const title = tr('Can’t show this file');
  if (code === 'VIEWER_REMOTE_TOO_LARGE') {
    return { title: tr('Too large to preview'), detail: message || tr('This file is too large.') };
  }
  if (code === 'ENOENT') {
    return { title, detail: tr('It is no longer on the server.') };
  }
  if (code === 'VIEWER_REMOTE_DENIED') {
    return { title, detail: tr('The server does not let this account read it.') };
  }
  if (code === 'VIEWER_REMOTE_NOT_A_FILE') {
    return { title, detail: tr('It is not a regular file.') };
  }
  if (code === 'VIEWER_REMOTE_CHANGED') {
    return { title, detail: tr('It changed on the server while Viewer read it.') };
  }
  if (code === 'VIEWER_REMOTE_DISCONNECTED') {
    return { title, detail: tr('The server went away while Viewer read it.') };
  }
  // the copy on this Mac could not be made: no room, or a folder Viewer will not use
  if (
    (code === 'VIEWER_REMOTE_CACHE_FULL' ||
      code === 'VIEWER_REMOTE_NO_ROOM' ||
      code === 'VIEWER_REMOTE_CACHE_FOLDER') &&
    message
  ) {
    return { title, detail: message };
  }
  reportPreviewProblem(error);
  return {
    title,
    detail:
      code?.startsWith('VIEWER_REMOTE_') && message ? message : tr('The server did not send it.'),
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
      label: tr('Refresh'),
      group: 'Preview',
      icon: 'refresh',
      aliases: ['rf', 'read again'],
      servers: true,
      when: (context) => context.paneID === actions.paneID && actions.usable(),
      run: actions.refresh,
    },
    {
      id: 'copy-server-path',
      label: tr('Copy Server Path'),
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

/** Offers a preview plane's server file by name, whatever the plane shows in its place. */
function ServerFileCommands({
  paneID,
  path,
  usable,
  location,
  refresh,
}: {
  paneID: string;
  path: string;
  usable: boolean;
  location: string | undefined;
  refresh(): void;
}): null {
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
  return null;
}

export interface ServerPreviewProps extends Pick<
  ComponentProps<typeof PreviewHost>,
  'quick' | 'within' | 'renderFooter'
> {
  path: string;
  /** The preview plane it fills; none where it shows a files plane's selection. */
  paneID?: string;
  active: boolean;
  interactive: boolean;
}

/**
 * A file on a server, in a preview plane. It is read whole when the plane comes into view and held
 * in memory, and nothing in the plane changes it. What was read stays shown if the server goes
 * away; **Refresh** reads it again. A larger video, sound or PDF is read in the ranges its reader
 * asks for instead: it is shown only while its server is there, and ends with a plain message when
 * it changes on the server or goes. A file whose reader needs a file, such as an archive, is copied
 * to a private folder of Viewer's on this Mac first, with its progress and **Cancel** in the plane,
 * and the copy goes when the plane lets it go. The plane follows its file: a rename of Viewer's
 * moves it to the new name, a change on the server is read again, and a file moved to the server's
 * Trash or gone says so.
 */
export function ServerPreview({
  path,
  paneID,
  active,
  interactive,
  ...host
}: ServerPreviewProps): ReactNode {
  const servers = useServers();
  const snapshot = serverOf(path, servers.connections);
  const known = !!snapshot;
  const usable = serverUsable(snapshot?.state);
  const [attempt, setAttempt] = useState(0);
  const [activated, setActivated] = useState(active);
  useEffect(() => {
    if (active) setActivated(true);
  }, [active]);
  const [load, setLoad] = useState<Load>({ kind: 'reading', key: '0\n0' });
  // a rename of Viewer's moves the plane to the file's new name (state/server-follow.ts): what was
  // read whole is still that file and stays shown, and what is read in ranges is read again there
  const [file, setFile] = useState({ path, count: 0 });
  let count = file.count;
  if (file.path !== path) {
    const kept =
      load.kind === 'ready' &&
      load.key === `${file.count}\n${attempt}` &&
      !load.resource.ranged &&
      renamedTo(getState().jobs, file.path, path);
    count = kept ? file.count : file.count + 1;
    setFile({ path, count });
  }
  const key = `${count}\n${attempt}`;
  const held = useRef<Held | undefined>(undefined);
  // the jobs already over when the file was read, which moved nothing of what was read
  const earlier = useRef<ReadonlySet<string>>(new Set());
  const where = useRef(path);
  useEffect(() => {
    where.current = path;
  }, [path]);
  // a file whose reader needs a file is copied to this Mac first, and a reader may ask for a copy
  const [copy, setCopy] = useServerCopy(
    (resource) =>
      !!held.current &&
      (resource === held.current.requestID || resource === held.current.resource?.id),
  );
  const stopCopy = () => {
    const mine = held.current;
    if (!copy) return;
    void window.viewer.release(copy.cancel).catch(() => {});
    setCopy(undefined);
    // the preview waited for it: nothing is shown, and Try Again copies it again
    if (mine && copy.cancel === mine.requestID) {
      held.current = undefined;
      setLoad({
        kind: 'failed',
        key: mine.key,
        title: tr('Can’t show this file'),
        detail: tr('The copy was stopped.'),
      });
    }
  };
  useEffect(() => {
    // what is read in ranges needs its server: it is let go, and read again when it is back
    if (!usable && held.current?.resource?.ranged) {
      release(held.current);
      held.current = undefined;
      setLoad({ kind: 'reading', key });
    }
    if (!activated || !usable || held.current?.key === key) {
      return;
    }
    release(held.current);
    const mine: Held = { key, requestID: crypto.randomUUID() };
    held.current = mine;
    earlier.current = finishedJobs();
    setCopy(undefined);
    setLoad({ kind: 'reading', key });
    void window.viewer.resource(path, mine.requestID).then(
      (resource) => {
        if (held.current !== mine) {
          void window.viewer.release(resource.id).catch(() => {});
          return;
        }
        mine.requestID = undefined;
        mine.resource = resource;
        setCopy(undefined);
        setLoad({ kind: 'ready', key, resource });
      },
      (error: unknown) => {
        if (held.current !== mine) {
          return;
        }
        // nothing is held: Try Again, or the server coming back, reads it once more
        held.current = undefined;
        setCopy(undefined);
        setLoad({ kind: 'failed', key, ...problem(error) });
      },
    );
  }, [activated, usable, key, path, setCopy]);
  // the plane closed, shows another file, or its server was removed: what was read is let go
  useEffect(
    () => () => {
      release(held.current);
      held.current = undefined;
    },
    [count, known],
  );
  // a file read in ranges that changed or went on the server can be read no more: it is let go
  useEffect(
    () =>
      window.viewer.onEvent((event) => {
        const mine = held.current;
        if (event.type !== 'remote-preview-ended' || mine?.resource?.id !== event.resource) return;
        release(mine);
        held.current = undefined;
        const said = problem({ code: event.code });
        // gone because Viewer moved it to the server's Trash, the plane says so
        const gone = event.code === 'ENOENT' && serverFileGone(where.current, earlier.current);
        setLoad({ kind: 'failed', key: mine.key, ...said, ...(gone ? { detail: gone } : {}) });
      }),
    [],
  );
  const refresh = () => setAttempt((value) => value + 1);
  const location = snapshot ? displayLocation(path, snapshot.connection) : undefined;
  const shown = load.key === key ? load : undefined;
  const ready = shown?.kind === 'ready' ? shown.resource : undefined;
  // read under the name it had: shown under the one it has now
  const resource = useMemo(
    () =>
      ready && ready.entry.path !== path
        ? { ...ready, entry: renamedEntry(ready.entry, path) }
        : ready,
    [ready, path],
  );
  useServerFileFollow({
    location: path,
    entry: activated && known && usable ? resource?.entry : undefined,
    earlier,
    changed: refresh,
    ended: (detail) => {
      release(held.current);
      held.current = undefined;
      setLoad({ kind: 'failed', key, title: tr('Can’t show this file'), detail });
    },
  });
  const name = remoteBaseName(path);
  // a files plane showing its selection has commands of its own
  const commands = paneID && (
    <ServerFileCommands
      paneID={paneID}
      path={path}
      usable={usable}
      location={location}
      refresh={refresh}
    />
  );
  const instead = (panel: ReactNode) => (
    <>
      {commands}
      {panel}
    </>
  );
  if (resource && known && (usable || !resource.ranged)) {
    // no path of its own: the host reads the bytes it is given, and asks nothing of this Mac
    return (
      <>
        {commands}
        <PreviewHost
          resource={resource}
          paneID={paneID}
          active={active}
          interactive={interactive}
          {...host}
        />
        {copy && snapshot && (
          <ServerCopy
            name={name}
            server={snapshot.connection.name}
            copy={copy}
            bar
            stop={stopCopy}
          />
        )}
      </>
    );
  }
  if (!usable) {
    return instead(<ServerState snapshot={snapshot} loaded={servers.loaded} />);
  }
  if (!activated) {
    return instead(
      <Empty
        icon="eye"
        title={tr('Preview paused')}
        detail={tr('Bring this plane into view to read the file from the server.')}
      />,
    );
  }
  if (shown?.kind === 'failed') {
    return instead(<Failure title={shown.title} detail={shown.detail} onRetry={refresh} />);
  }
  if (copy) {
    return instead(
      <ServerCopy name={name} server={snapshot!.connection.name} copy={copy} stop={stopCopy} />,
    );
  }
  return instead(
    <Loading
      label={tr('Reading {name} from {name2}…', { name, name2: snapshot!.connection.name })}
    />,
  );
}
