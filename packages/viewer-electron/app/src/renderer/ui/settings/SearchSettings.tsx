import { useEffect, useState } from 'react';
import type { IndexStatus } from '../../../domain/services';
import { Field } from './SettingField';
import { IconButton, PathField } from '../primitives';
import { useHome } from '../PathLabel';
import { pathFromInput, pathInputText, pathText } from '../../../domain/files/path-label';
import type { SettingsEditor } from './editor';
import { commonSearchExclusions } from '../../../domain/search/exclusions';
import type { DesktopEvent } from '../../../domain/contracts';
import { errorMessage } from '../../../domain/errors';
import { followSnapshot } from '../../state/requests';
import { plural } from '../../../domain/plural';
import { formatBytes } from '../../../domain/files/entries';
import { statusLabel } from '../status-labels';

/** From this size on, the index is worth making smaller: Settings says how. */
const largeIndexBytes = 1_000_000_000;

/** What the index takes on this Mac, as a sentence. The count of files is said only for several
 * locations: one location shows its own count just above. */
export function indexSizeLabel(index: IndexStatus): string | undefined {
  if (index.bytes === undefined) return undefined;
  const size = formatBytes(index.bytes);
  return index.roots.length > 1
    ? `The index holds ${plural(index.count, 'file')} and takes ${size} on this Mac.`
    : `The index takes ${size} on this Mac.`;
}

/** Search scope, traversal exclusions and permission to index document contents. */
export function SearchSettings({ editor }: { editor: SettingsEditor }) {
  const { snapshot, patch, patches, save, error: setError } = editor;
  const settings = snapshot.settings;
  const recommended = [...new Set([...settings.search.exclusions, ...commonSearchExclusions])];
  const hasCommonExclusions = commonSearchExclusions.every((rule) =>
    settings.search.exclusions.includes(rule),
  );
  const [index, setIndex] = useState<IndexStatus>();
  const home = useHome();
  useEffect(
    () =>
      followSnapshot<IndexStatus | undefined, DesktopEvent>({
        load: () => window.viewer.indexStatus(),
        subscribe: (listener) => window.viewer.onEvent(listener),
        apply: (status, event) => (event.type === 'index' ? event.status : status),
        set: setIndex,
        failed: (error) => setError(errorMessage(error)),
      }).stop,
    [setError],
  );
  return (
    <>
      <h2>Indexed locations</h2>
      {settings.search.roots.map((root) => {
        const status = index?.roots.find((item) => item.path === root);
        return (
          <div className="settings-location" key={root}>
            <span>
              <PathField path={root} onError={(error) => setError(errorMessage(error))} />
              <small>
                {status
                  ? `${statusLabel(status.status)} · ${plural(status.count, 'file')}` +
                    (status.errors ? ` · ${plural(status.errors, 'file')} couldn’t be read` : '')
                  : 'Waiting to index'}
              </small>
            </span>
            <label>
              <input
                type="checkbox"
                checked={settings.search.contentRoots.includes(root)}
                onChange={(event) =>
                  patch(
                    'settings.search.contentRoots',
                    event.target.checked
                      ? [...settings.search.contentRoots, root]
                      : settings.search.contentRoots.filter((item) => item !== root),
                  )
                }
              />{' '}
              Contents
            </label>
            <IconButton
              icon="close"
              label="Remove indexed location"
              onClick={() =>
                patches([
                  {
                    path: 'settings.search.roots',
                    value: settings.search.roots.filter((item) => item !== root),
                  },
                  {
                    path: 'settings.search.contentRoots',
                    value: settings.search.contentRoots.filter((item) => item !== root),
                  },
                ])
              }
            />
          </div>
        );
      })}
      {index?.roots.some((root) => root.status === 'limited') && (
        <p className="settings-note" role="status">
          Results are incomplete. Raise the index size limit or exclude folders to continue
          indexing. You can still search the current folder.
        </p>
      )}
      {index && indexSizeLabel(index) && (
        <p className="settings-note">
          {indexSizeLabel(index)}
          {(index.bytes ?? 0) >= largeIndexBytes &&
            (hasCommonExclusions
              ? ' Exclude folders you never search to make it smaller.'
              : ' Add Common Exclusions, below, to make it smaller.')}
        </p>
      )}
      <div className="settings-actions">
        <button
          onClick={() => {
            void window.viewer
              .chooseFolder()
              .then((root) => {
                if (root && !settings.search.roots.includes(root))
                  patch('settings.search.roots', [...settings.search.roots, root]);
              })
              .catch((error) => setError(error.message));
          }}
        >
          Add Location…
        </button>
        <button
          onClick={() => {
            void window.viewer.indexRebuild().catch((error) => setError(error.message));
          }}
        >
          Rebuild Index
        </button>
      </div>
      <h2>Saved searches</h2>
      {settings.savedSearches.map((search) => (
        <div className="settings-location" key={search.id}>
          <span>
            {search.name}
            <small>
              {search.query} · {search.root ? pathText(search.root, home) : 'Indexed locations'}
            </small>
          </span>
          <IconButton
            icon="close"
            label={'Remove saved search ' + search.name}
            onClick={() =>
              patch(
                'settings.savedSearches',
                settings.savedSearches.filter((item) => item.id !== search.id),
              )
            }
          />
        </div>
      ))}
      <h2>Excluded names and paths</h2>
      <p className="settings-note">
        One name or full path per line. A matching folder and everything inside it are skipped
        during indexing, document text search and subfolder searches. Names such as node_modules and
        .venv match anywhere; full paths exclude one location. These are not glob patterns.
      </p>
      <Field
        multiline
        label="Excluded search names and paths"
        value={settings.search.exclusions
          .map((rule) => (rule === home ? '~/' : pathInputText(rule, home)))
          .join('\n')}
        save={(value) =>
          patch(
            'settings.search.exclusions',
            value
              .split('\n')
              .map((value) => value.trim())
              .map((rule) => (rule.startsWith('~/') ? pathFromInput(rule, home) : rule))
              .filter(Boolean),
          )
        }
      />
      <div className="settings-actions">
        <button
          disabled={hasCommonExclusions || recommended.length > 200}
          onClick={() =>
            save((current) => [
              {
                path: 'settings.search.exclusions',
                // A textarea blur may still be saving. Merge after that write settles.
                value: [
                  ...new Set([...current.settings.search.exclusions, ...commonSearchExclusions]),
                ],
              },
            ])
          }
        >
          Add Common Exclusions
        </button>
      </div>
      <p className="settings-note">
        Names are indexed on this Mac. Contents are read only where Contents is on. A disconnected
        drive keeps its last results.
      </p>
    </>
  );
}
