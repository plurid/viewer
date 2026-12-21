import { useEffect, useMemo, useRef, useState } from 'react';
import type { FileEntry } from '../../domain/contracts';
import { remoteSearchPartial, remoteSearchQuery } from '../../domain/remote/search';
import type { RemoteSearchBatch } from '../../domain/remote/search';
import { QueryError } from '../../domain/search/query';
import type { FileQuery } from '../../domain/search/query';

const everything: FileQuery = { root: null, words: [], tags: [], needsStat: false };
/** How often streamed matches reach the view while a search runs, as on this Mac. */
const resultInterval = 100;
/** How long typing pauses before a search starts, as on this Mac. */
const typingPause = 250;

/**
 * A query typed for a server folder, read as a folder search on this Mac reads one: while what is
 * being typed does not read, the last query that did keeps the list, and the problem is said.
 */
export function useServerQuery(text: string): { query: FileQuery; problem?: string } {
  const last = useRef(everything);
  const read = useMemo(() => {
    try {
      return { query: remoteSearchQuery(text) };
    } catch (error) {
      if (error instanceof QueryError) return { problem: error.message };
      throw error;
    }
  }, [text]);
  if (read.query) last.current = read.query;
  return { query: read.query ?? last.current, problem: read.problem };
}

export interface ServerSearch {
  entries: FileEntry[];
  running: boolean;
  /** The search's last report: what it has looked at, and why it ended. */
  batch?: RemoteSearchBatch;
  /** Stopped by the person. */
  cancelled: boolean;
  /** Whether matches may be missing. */
  partial: boolean;
  stop(): void;
}

/**
 * A search for names under a server folder, for one plane: it starts once typing pauses and stops
 * when the query, the folder or Show Hidden Files changes, when the plane closes and when the
 * server is no longer connected. `run` changes to search again, as Refresh does.
 */
export function useServerSearch(options: {
  plane: string;
  root: string;
  query: string;
  enabled: boolean;
  showHidden: boolean;
  run: number;
}): ServerSearch {
  const { plane, root, query, enabled, showHidden, run } = options;
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [running, setRunning] = useState(false);
  const [batch, setBatch] = useState<RemoteSearchBatch>();
  const [cancelled, setCancelled] = useState(false);
  const current = useRef('');
  useEffect(() => {
    setEntries([]);
    setBatch(undefined);
    setCancelled(false);
    if (!enabled || !query.trim()) {
      setRunning(false);
      return;
    }
    const id = crypto.randomUUID();
    current.current = id;
    setRunning(true);
    const found: FileEntry[] = [];
    let latest: RemoteSearchBatch | undefined;
    let shown: ReturnType<typeof setTimeout> | undefined;
    let started = false;
    const show = () => {
      shown = undefined;
      if (!latest) return;
      setEntries(found.slice());
      setBatch(latest);
      setRunning(!latest.done);
    };
    const remove = window.viewer.onEvent((event) => {
      if (event.type !== 'remote-search' || event.batch.id !== id) return;
      found.push(...event.batch.entries);
      latest = event.batch;
      if (event.batch.done) {
        clearTimeout(shown);
        show();
      } else shown ??= setTimeout(show, resultInterval);
    });
    const timer = setTimeout(() => {
      started = true;
      void window.viewer
        .remoteSearch({ type: 'start', id, plane, root, query: query.trim(), showHidden })
        .catch((error: Error) => {
          if (current.current !== id) return;
          latest = {
            id,
            entries: [],
            done: true,
            visited: 0,
            folders: 0,
            skipped: 0,
            unreadable: 0,
            cut: 0,
            error: error.message,
          };
          show();
        });
    }, typingPause);
    return () => {
      clearTimeout(timer);
      clearTimeout(shown);
      remove();
      if (current.current === id) current.current = '';
      if (started) void window.viewer.remoteSearch({ type: 'stop', id }).catch(() => {});
    };
  }, [plane, root, query, enabled, showHidden, run]);
  return {
    entries,
    running,
    batch,
    cancelled,
    partial: cancelled || (!!batch?.done && remoteSearchPartial(batch)),
    stop: () => {
      const id = current.current;
      if (id) void window.viewer.remoteSearch({ type: 'stop', id }).catch(() => {});
      current.current = '';
      setCancelled(true);
      setRunning(false);
    },
  };
}
