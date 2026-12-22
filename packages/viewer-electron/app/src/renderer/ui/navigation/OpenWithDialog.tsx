import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ApplicationChoices, NativeApplication } from '@/domain/files/metadata';
import { Dialog, Loading } from '@/renderer/ui/primitives';
import { announce } from '@/renderer/state/store';
import { rememberFile } from '@/renderer/state/recent-files';
import { Icon } from '@/renderer/ui/Icon';
import { errorText } from '@/renderer/ui/error-text';

export function OpenWithDialog({ paths, onClose }: { paths: string[]; onClose(): void }) {
  const [choices, setChoices] = useState<ApplicationChoices>();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [always, setAlways] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    void window.viewer
      .applications(paths)
      .then((value) => {
        if (live) setChoices(value);
      })
      .catch((error) => {
        if (live) {
          setError(errorText(error));
          setChoices({ supported: true, applications: [] });
        }
      });
    return () => {
      live = false;
    };
  }, [paths]);
  const applications = useMemo(
    () =>
      choices?.applications.filter((app) =>
        app.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
      ) || [],
    [choices, query],
  );
  const selected = applications[Math.min(index, Math.max(0, applications.length - 1))];
  const openAll = async (application: NativeApplication) => {
    const previous = always ? await window.viewer.alwaysOpenWith(paths, application.id) : undefined;
    await window.viewer.openWith(paths, application.id);
    // the first of them ends at the top of Recent Files
    for (const path of paths.toReversed()) rememberFile(path);
    if (previous === undefined) return;
    announce(
      tr('{name} now opens every {kind}.', { name: application.name, kind: choices?.kind }),
      previous && previous.id !== application.id
        ? async () => {
            await window.viewer.alwaysOpenWith(paths, previous.id);
          }
        : undefined,
    );
  };
  const open = async (application: NativeApplication) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await openAll(application);
      onClose();
    } catch (error) {
      setError(errorText(error));
      setBusy(false);
    }
  };
  const choose = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const application = await window.viewer.chooseApplication();
      if (application) {
        await openAll(application);
        onClose();
      }
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={tr('Open With')}
      onClose={() => {
        if (!busy) onClose();
      }}
      className="open-with-dialog"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (selected) void open(selected);
        }}
      >
        <label className="application-search">
          <Icon name="search" size={18} />
          <input
            data-autofocus
            aria-label={tr('Search applications')}
            aria-controls="application-options"
            aria-activedescendant={selected ? `application-${selected.id}` : undefined}
            placeholder={tr('Search applications…')}
            value={query}
            disabled={busy}
            onChange={(event) => {
              setQuery(event.target.value);
              setIndex(0);
            }}
            onKeyDown={(event) => {
              if (['ArrowUp', 'ArrowDown'].includes(event.key)) {
                event.preventDefault();
                const next = Math.max(
                  0,
                  Math.min(applications.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)),
                );
                setIndex(next);
                list.current?.children[next]?.scrollIntoView({ block: 'nearest' });
              }
            }}
          />
        </label>
        <div
          id="application-options"
          className="application-options"
          ref={list}
          role="listbox"
          aria-label={tr('Compatible applications')}
        >
          {!choices ? (
            <Loading label={tr('Finding applications…')} />
          ) : !applications.length ? (
            <p className="application-empty">
              {choices.supported
                ? query
                  ? tr('No matching applications.')
                  : tr('No apps are registered for this kind of file. Use Choose Application…')
                : tr("Viewer can't list apps on this system. Use Open in Default App instead.")}
            </p>
          ) : (
            applications.map((app, i) => (
              <button
                key={app.id}
                id={`application-${app.id}`}
                type="button"
                role="option"
                aria-selected={app.id === selected?.id}
                disabled={busy}
                className="application-option"
                // as Finder's chooser: a click selects, a double-click or Return opens
                onClick={() => setIndex(i)}
                onDoubleClick={() => {
                  void open(app);
                }}
              >
                <ApplicationIcon id={app.id} />
                <span>{app.name}</span>
                {app.default && <small>{tr('Default')}</small>}
              </button>
            ))
          )}
        </div>
        {choices?.kind && (
          <label className="application-always">
            <input
              type="checkbox"
              checked={always}
              disabled={busy}
              onChange={(event) => setAlways(event.target.checked)}
            />
            <span>
              {tr('Always open every {kind} with this app, in Finder too', { kind: choices.kind })}
            </span>
          </label>
        )}
        {error && (
          <p className="error" role="alert">
            {trMessage(error)}
          </p>
        )}
        <footer>
          <button
            type="button"
            disabled={busy || choices?.supported === false}
            onClick={() => {
              void choose();
            }}
          >
            {tr('Choose Application…')}
          </button>
          <span className="toolbar-spacer" />
          <button type="button" disabled={busy} onClick={onClose}>
            {tr('Cancel')}
          </button>
          <button type="submit" className="primary" disabled={busy || !selected}>
            {busy ? tr('Opening…') : tr('Open')}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

const applicationIcons = new Map<string, string>();
/** An application's own icon in its Open With row; the generic symbol while it loads or without one. */
function ApplicationIcon({ id }: { id: string }) {
  const [icon, setIcon] = useState(() => applicationIcons.get(id) ?? '');
  useEffect(() => {
    if (applicationIcons.has(id)) return;
    let live = true;
    void window.viewer
      .applicationIcon(id)
      .then((value) => {
        applicationIcons.set(id, value);
        if (live) setIcon(value);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [id]);
  return icon ? (
    <img className="app-icon" src={icon} alt="" width={18} height={18} draggable={false} />
  ) : (
    <Icon name="external" size={18} />
  );
}
