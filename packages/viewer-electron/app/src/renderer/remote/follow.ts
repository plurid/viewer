import { tr } from '@/domain/language/text';
import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { FileEntry } from '@/domain/contracts';
import { isActiveJob } from '@/domain/operations/jobs';
import { serverJobOn } from '@/domain/remote/follow';
import { remoteBaseName, remoteParent } from '@/domain/remote/location';
import { getState, subscribe } from '@/renderer/state/core';

/** The jobs this window has heard of that are over: none of them is what moves a file read now. */
export function finishedJobs(): ReadonlySet<string> {
  return new Set(
    getState()
      .jobs.filter((job) => !isActiveJob(job))
      .map((job) => job.id),
  );
}

/**
 * Why a server file that was read is not there now, in the plane's words: a job of Viewer's moved
 * it to the server's Trash, or it went some other way. Undefined while a rename of Viewer's is
 * taking it to a new name, which the plane follows.
 */
export function serverFileGone(location: string, earlier: ReadonlySet<string>): string | undefined {
  const job = serverJobOn(getState().jobs, location, earlier);
  if (job === 'rename') return undefined;
  return job === 'trash'
    ? tr('It was moved to the server’s Trash.')
    : tr('It is no longer on the server.');
}

/** The entry of a file read at one place, as it is named at another after a rename. */
export function renamedEntry(entry: FileEntry, location: string): FileEntry {
  const name = remoteBaseName(location);
  const dot = name.lastIndexOf('.');
  return {
    ...entry,
    path: location,
    name,
    parent: remoteParent(location),
    extension: dot > 0 ? name.slice(dot + 1).toLowerCase() : '',
    hidden: name.startsWith('.'),
  };
}

/**
 * A preview plane following its server file, as a plane follows a file on this Mac (PreviewHost):
 * its folder is watched through the folder views' own polling, and a change there counts once the
 * file's size or time differs from what was read; then `changed` reads it again. A file that is no
 * longer there ends with `ended`, saying whether Viewer moved it to the server's Trash; a move to
 * the Trash by a job of Viewer's says so as soon as the job is over, with no request to the server.
 * Nothing is followed until `entry`, the file as it was read, is given.
 */
export function useServerFileFollow(options: {
  location: string;
  entry: FileEntry | undefined;
  /** The jobs over when the file was read: those moved nothing that was read. */
  earlier: RefObject<ReadonlySet<string>>;
  changed(): void;
  ended(detail: string): void;
}): void {
  const { location, entry, earlier } = options;
  const actions = useRef(options);
  useEffect(() => {
    actions.current = options;
  });
  useEffect(() => {
    if (!entry) return;
    const folder = remoteParent(location);
    const subscriber = crypto.randomUUID();
    void window.viewer.watch(folder, subscriber).catch(() => {});
    let live = true;
    let checking = false;
    let again = false;
    const end = (detail: string) => {
      if (!live) return;
      live = false;
      actions.current.ended(detail);
    };
    const check = async (): Promise<void> => {
      try {
        const latest = await window.viewer.stat(location);
        // a link's own entry is not its file's
        if (!live || latest.kind !== 'file') return;
        if (latest.size !== entry.size || latest.modified !== entry.modified) {
          live = false;
          actions.current.changed();
        }
      } catch (error) {
        if (!live || (error as { code?: string } | undefined)?.code !== 'ENOENT') return;
        const gone = serverFileGone(location, earlier.current);
        if (gone) end(gone);
      }
    };
    const changed = () => {
      if (checking) {
        again = true;
        return;
      }
      checking = true;
      const run = (): Promise<void> =>
        check().then(() => {
          if (!again || !live) return;
          again = false;
          return run();
        });
      void run().finally(() => {
        checking = false;
      });
    };
    const off = window.viewer.onEvent((event) => {
      if (event.type === 'folder-changed' && event.path === folder) changed();
    });
    let jobs = getState().jobs;
    const stop = subscribe(() => {
      if (getState().jobs === jobs) return;
      jobs = getState().jobs;
      const trashed = jobs.some(
        (job) =>
          job.kind === 'trash' &&
          job.status === 'completed' &&
          serverJobOn([job], location, earlier.current) === 'trash',
      );
      if (trashed) end(tr('It was moved to the server’s Trash.'));
    });
    return () => {
      live = false;
      off();
      stop();
      void window.viewer.unwatch(subscriber).catch(() => {});
    };
  }, [location, entry, earlier]);
}
