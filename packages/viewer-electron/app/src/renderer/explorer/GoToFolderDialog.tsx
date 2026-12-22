import { tr, trMessage } from '@/domain/language/text';
import { FolderHistoryRecovery } from '@/renderer/ui/FolderHistoryRecovery';
import { subscribeFolderRemaps } from './folder-availability';
import { pathMapper } from '@/domain/files/changes';
import { useEffect, useId, useRef, useState } from 'react';
import { pathInputText } from '@/domain/files/path-label';
import { trashLocation } from '@/domain/files/trash';
import { errorText } from '@/renderer/ui/error-text';
import { baseName } from '@/domain/workspaces/planes';
import { getState, useViewer } from '@/renderer/state/core';
import { clearRecentFolders } from '@/renderer/state/places';
import { Button, Dialog } from '@/renderer/ui/primitives';
import { Icon } from '@/renderer/ui/Icon';
import { PathLabel, useHomeText } from '@/renderer/ui/PathLabel';
import { resolveFolderInput } from '@/renderer/commands/smart-palette';
import { useFolderSuggestions } from './useFolderSuggestions';
import { plural } from '@/domain/plural';
import './go-to-folder.css';

const incompleteText = tr("Viewer couldn't check some folders. Type a path, or try again.");

export function GoToFolderDialog({
  initial,
  onOpen,
  onClose,
}: {
  initial?: string;
  onOpen(path: string): Promise<unknown>;
  onClose(): void;
}) {
  const [folder] = useState(() => {
    const { bootstrap, saved, activePane } = getState();
    const current = saved.workspaces
      .find((space) => space.id === saved.activeWorkspace)
      ?.panes.find((pane) => pane.id === activePane && pane.type === 'folder');
    return current?.path ?? bootstrap.home;
  });
  const [query, setQuery] = useState(() =>
    pathInputText(initial ?? folder, getState().bootstrap.home),
  );
  const [edited, setEdited] = useState(false);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const shownError = useHomeText(error);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);
  const { paths, checking, hasHistory, incomplete } = useFolderSuggestions(edited ? query : '');
  const canClear = useViewer(
    (state) => state.saved.recents.length > 0 || Object.keys(state.saved.visits ?? {}).length > 0,
  );
  const recovery = useViewer((state) => state.folderRecovery);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  const id = useId();
  useEffect(
    () => subscribeFolderRemaps((changes) => setSelected((path) => pathMapper(changes)(path))),
    [],
  );
  const typedPath = query === trashLocation || /^(?:[/~]|\.{1,2}\/|[a-z]:[\\/])/i.test(query);
  const index = selected ? paths.indexOf(selected) : edited && !typedPath && paths.length ? 0 : -1;
  const choice = paths[index];
  useEffect(() => {
    if (edited && !typedPath && !selected && paths[0]) setSelected(paths[0]);
  }, [edited, typedPath, selected, paths]);
  useEffect(() => {
    live.current = true;
    input.current?.select();
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [choice]);

  const open = async (suggestion = choice) => {
    if (busy) return;
    if (!suggestion && !typedPath && checking) {
      setPending(true);
      return;
    }
    setPending(false);
    if (suggestion) setSelected(suggestion);
    setBusy(true);
    setError('');
    try {
      const path =
        suggestion ||
        (typedPath
          ? /^(?:\.{1,2}\/|~(?:\/|$))/.test(query)
            ? resolveFolderInput(query, getState().bootstrap.home, folder).replace(/(.)\/$/, '$1')
            : query
          : paths[0]);
      if (!path)
        throw new Error(
          incomplete ? incompleteText : tr('No matching folders. Type a path such as ~/Documents.'),
        );
      // Recheck on selection: a volume may have disappeared after the suggestions arrived.
      let destination = path;
      if (path !== trashLocation) {
        const entry = await window.viewer.stat(path);
        if (!entry?.directory) throw new Error(tr("That's a file, not a folder."));
        destination = entry.path;
      }
      if (!live.current) return;
      await onOpen(destination);
      if (live.current) onClose();
    } catch (cause) {
      if (live.current) {
        const message = errorText(cause);
        setError(
          /^(?:\d|ENOENT|ENOTDIR)|Invalid input/i.test(message)
            ? tr("Can't open this folder. Check the path and try again.")
            : /[.!?]$/.test(message)
              ? message
              : `${message}.`,
        );
      }
    } finally {
      if (live.current) setBusy(false);
    }
  };
  useEffect(() => {
    if (pending && !checking) void open(paths[0]);
  });

  return (
    <Dialog title={tr('Go to Folder')} onClose={onClose} className="go-to-folder-dialog">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void open();
        }}
      >
        <label className="field-label" htmlFor={`${id}-input`}>
          {tr('Folder path or name')}
        </label>
        <input
          ref={input}
          id={`${id}-input`}
          data-autofocus
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={paths.length > 0}
          aria-controls={`${id}-list`}
          aria-activedescendant={choice ? `${id}-option-${index}` : undefined}
          aria-describedby={`${id}-status`}
          autoComplete="off"
          spellCheck={false}
          maxLength={32768}
          placeholder={tr('Folder name or ~/Documents')}
          value={query}
          readOnly={busy}
          aria-busy={busy}
          onChange={(event) => {
            setQuery(event.target.value);
            setEdited(true);
            setPending(false);
            setSelected('');
            setError('');
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              event.stopPropagation();
              void open();
            } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && paths.length) {
              event.preventDefault();
              event.stopPropagation();
              setPending(false);
              setSelected(
                paths[
                  index < 0
                    ? event.key === 'ArrowDown'
                      ? 0
                      : paths.length - 1
                    : (index + (event.key === 'ArrowDown' ? 1 : -1) + paths.length) % paths.length
                ]!,
              );
            }
          }}
        />
        <p id={`${id}-status`} className="go-to-folder-status" role="status">
          {checking ? (
            tr('Checking folders…')
          ) : paths.length ? (
            <>
              {`${plural(paths.length, 'suggested folder')}.`}
              {incomplete && tr(" Viewer couldn't check some folders.")}
              {/* the keys are for a screen reader; sighted people see the list */}
              <span className="visually-hidden"> {tr('Use ↑ and ↓ to choose.')}</span>
            </>
          ) : incomplete ? (
            incompleteText
          ) : edited && query ? (
            tr('No matching folders. Type a path such as ~/Documents.')
          ) : hasHistory ? (
            tr('No recent folders. Type a path such as ~/Documents.')
          ) : (
            tr('Visit a folder to see suggestions here.')
          )}
        </p>
        <div
          ref={list}
          id={`${id}-list`}
          role="listbox"
          aria-label={tr('Folder suggestions')}
          className="command-results"
        >
          {paths.map((path, row) => (
            <button
              key={path}
              id={`${id}-option-${row}`}
              type="button"
              role="option"
              aria-selected={index === row}
              tabIndex={-1}
              className="command-result"
              title={path}
              disabled={busy}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => void open(path)}
            >
              <Icon name="folder" size={16} />
              <span className="command-result-text">
                <span>{baseName(path)}</span>
                <small>
                  <PathLabel path={path} tooltip={false} />
                </small>
              </span>
            </button>
          ))}
        </div>
        {error && (
          <p className="error" role="alert">
            {trMessage(shownError)}
          </p>
        )}
        <FolderHistoryRecovery onEnd={() => input.current?.focus()} />
        <footer>
          {(canClear || recovery) && (
            <Button
              type="button"
              variant="secondary"
              className="dialog-secondary-action"
              disabled={busy || !canClear}
              onClick={() => {
                clearRecentFolders();
                input.current?.focus();
              }}
            >
              {tr('Clear Recent Folders')}
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={onClose}>
            {tr('Cancel')}
          </Button>
          <Button type="submit" variant="primary" disabled={busy || (!query.trim() && !choice)}>
            {tr('Go')}
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}
