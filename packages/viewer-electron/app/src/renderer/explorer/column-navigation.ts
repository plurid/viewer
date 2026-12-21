import { useCallback, useEffect, useMemo } from 'react';
import type { FileEntry } from '../../domain/contracts';
import { browsable } from '../../domain/files/entries';
import { browseSession, useBrowseField } from '../workspace/sessions';
import type { FileModifiers, FileSelection } from './selection';
import { pathContains } from '../../domain/files/paths';
import { hasRemoteLocationScheme } from '../../domain/remote/location';

const plain = { shiftKey: false, metaKey: false, ctrlKey: false };
/** The active column owns selection, traversal and operation destinations together. */
export function useColumnNavigation(
  id: string,
  path: string,
  entries: FileEntry[],
  ready: boolean,
  selecting: FileSelection,
) {
  const session = browseSession(id, path);
  const [trail, setTrail] = useBrowseField(id, path, 'columnTrail');
  const [, setDirectory] = useBrowseField(id, path, 'columnDirectory');
  const visitDirectory = useCallback(
    (directory: string) => {
      if (session.columnDirectory === directory) return;
      setDirectory(directory);
    },
    [session, setDirectory],
  );
  // Fresh per plane and folder: the keys reset these mutable holders on navigation.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const scopes = useMemo(() => new Map<string, FileEntry[]>(), [id, path]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pending = useMemo(() => ({ current: undefined as string | undefined }), [id, path]);
  const reveal = useCallback(
    (entry: FileEntry) => {
      const depth = session.columnTrail.indexOf(entry.parent);
      if (depth < 0) return;
      setTrail((value) => {
        // an application shows its preview, not a column of its bundle, as in Finder
        const next = [...value.slice(0, depth + 1), ...(browsable(entry) ? [entry.path] : [])];
        return next.length === value.length && next.every((part, index) => value[index] === part)
          ? value
          : next;
      });
      session.columnScope = entry.parent;
      visitDirectory(browsable(entry) ? entry.path : entry.parent);
    },
    [session, setTrail, visitDirectory],
  );
  const choose = useCallback(
    (entry: FileEntry, modifiers: FileModifiers, scope: FileEntry[]) => {
      selecting.click(entry, modifiers, scope);
      pending.current = undefined;
      reveal(entry);
    },
    [selecting, reveal, pending],
  );
  const register = useCallback(
    // `partial`: the listing is cut short, so a folder it does not name may still be there
    (directory: string, scope: FileEntry[], listing = scope, partial = false) => {
      const depth = session.columnTrail.indexOf(directory);
      if (depth < 0) return;
      scopes.set(directory, scope);
      const child = session.columnTrail[depth + 1];
      // a server can leave out of a listing a folder it opens, such as one mounted on demand; when
      // the folder this plane shows is gone, its own listing says so
      const shown = !!child && hasRemoteLocationScheme(path) && pathContains(child, path);
      if (
        child &&
        !partial &&
        !shown &&
        !listing.some((entry) => entry.directory && entry.path === child)
      ) {
        selecting.removeBranch(child);
        setTrail((value) => value.slice(0, depth + 1));
        if (!scopes.has(session.columnScope) || pathContains(child, session.columnScope))
          session.columnScope = directory;
        visitDirectory(directory);
        pending.current = undefined;
      }
      for (const selected of session.selection) {
        const cached = session.cache.get(selected);
        if (cached?.parent === directory && !scope.some((entry) => entry.path === selected))
          selecting.removeBranch(selected);
      }
      if (pending.current === directory) {
        pending.current = undefined;
        session.columnScope = directory;
        visitDirectory(directory);
        if (scope[0]) choose(scope[0], plain, scope);
      }
    },
    [path, session, selecting, setTrail, visitDirectory, choose, scopes, pending],
  );
  useEffect(() => {
    if (ready) register(path, entries);
  }, [path, entries, ready, register]);
  const scope = () =>
    scopes.get(session.columnScope) || (session.columnScope === path ? entries : []);
  return {
    trail,
    register,
    unregister: useCallback(
      (directory: string) => {
        scopes.delete(directory);
      },
      [scopes],
    ),
    reveal,
    choose,
    directory: () => session.columnDirectory,
    activeDirectory: () => session.columnScope,
    scope,
    activate(directory: string) {
      session.columnScope = directory;
      visitDirectory(directory);
    },
    move(key: string, shift: boolean) {
      const entries = scope();
      selecting.move(entries, key, shift);
      const entry = entries.find((item) => item.path === session.cursor);
      if (entry) reveal(entry);
    },
    right() {
      const entry = scope().find((item) => item.path === session.cursor);
      if (!entry || !browsable(entry)) return;
      reveal(entry);
      const children = scopes.get(entry.path);
      if (children) {
        session.columnScope = entry.path;
        if (children[0]) choose(children[0], plain, children);
      } else pending.current = entry.path;
    },
    left(): boolean {
      const current = scope().find((item) => item.path === session.cursor);
      const directory = current?.parent || session.columnScope;
      const parent = session.columnTrail[session.columnTrail.indexOf(directory) - 1];
      const entries = parent ? scopes.get(parent) : undefined;
      const entry = entries?.find((entry) => entry.path === directory);
      if (!entry || !entries) return false;
      choose(entry, plain, entries);
      return true;
    },
  };
}
export type ColumnNavigation = ReturnType<typeof useColumnNavigation>;
