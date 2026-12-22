import { currentLanguage, tr, trMessage } from '@/domain/language/text';
import { useRef, useState } from 'react';
import type { DuplicateGroup, DuplicateResult } from '@/domain/comparison/duplicates';
import { sourceVersion } from '@/domain/files/inspection';
import { formatBytes } from '@/domain/files/entries';
import { Dialog, Loading } from '@/renderer/ui/primitives';
import { PathLabel, useHome } from '@/renderer/ui/PathLabel';
import { prepareOperationReview } from '@/renderer/ui/operations/OperationReview';
import { errorText } from '@/renderer/ui/error-text';
import { pathText, sharedFolder } from '@/domain/files/path-label';
import { useWindowEvent } from '@/renderer/app/window-events';
import { plural } from '@/domain/plural';

const page = 100;
/**
 * The folder a group's copies share, when they read better from it than from `~` or the root:
 * each copy is read from it, so two copies never read alike.
 */
const groupFolder = (group: DuplicateGroup, home: string) =>
  sharedFolder(
    group.files.map((file) => file.path),
    home,
  );
const reclaimable = (groups: readonly DuplicateGroup[], chosen?: ReadonlySet<string>) =>
  groups.reduce(
    (total, group) =>
      total +
      group.size *
        (chosen
          ? group.files.filter((file) => chosen.has(file.path)).length
          : group.files.length - 1),
    0,
  );

/** Finds identical files and prepares a reviewed move to Trash for chosen copies. Nothing
 * is selected at first, and every group always keeps at least one copy. */
export function DuplicateControls() {
  const [open, setOpen] = useState(false);
  const [roots, setRoots] = useState<string[]>([]);
  const [running, setRunning] = useState('');
  const [result, setResult] = useState<DuplicateResult>();
  const home = useHome();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [shown, setShown] = useState(page);
  const [error, setError] = useState('');
  const activeRun = useRef('');
  const cancelRun = () => {
    const id = activeRun.current;
    activeRun.current = '';
    setRunning('');
    if (id) void window.viewer.duplicates({ kind: 'cancel', id }).catch(() => {});
  };
  useWindowEvent('viewer:duplicates', (folders) => {
    cancelRun();
    setRoots(folders);
    setResult(undefined);
    setChosen(new Set());
    setShown(page);
    setError('');
    setOpen(true);
  });
  if (!open) return null;
  const close = () => {
    cancelRun();
    setOpen(false);
  };
  const search = async () => {
    const id = crypto.randomUUID();
    activeRun.current = id;
    setRunning(id);
    setError('');
    setResult(undefined);
    setChosen(new Set());
    try {
      const value = await window.viewer.duplicates({ kind: 'run', id, roots });
      if (activeRun.current === id && value) setResult(value);
    } catch (value) {
      if (activeRun.current === id) setError(errorText(value));
    } finally {
      if (activeRun.current === id) {
        activeRun.current = '';
        setRunning('');
      }
    }
  };
  const choose = async () => {
    const folder = await window.viewer.chooseFolder();
    if (folder) {
      setRoots([folder]);
      setResult(undefined);
    }
  };
  const toggle = (group: DuplicateGroup, path: string) => {
    const next = new Set(chosen);
    if (next.has(path)) next.delete(path);
    // The last unchosen copy of a group is never offered.
    else if (group.files.filter((file) => !next.has(file.path)).length > 1) next.add(path);
    setChosen(next);
  };
  const allButOldest = () =>
    setChosen(
      new Set(result?.groups.flatMap((group) => group.files.slice(1).map((file) => file.path))),
    );
  const review = async () => {
    if (!result) return;
    const files = result.groups.flatMap((group) =>
      group.files.filter((file) => chosen.has(file.path)),
    );
    try {
      await prepareOperationReview(tr('Move Duplicate Files to Trash'), [
        {
          kind: 'trash',
          sources: files.map((file) => file.path),
          expectedSources: files.map((file) => ({ path: file.path, version: sourceVersion(file) })),
        },
      ]);
      setOpen(false);
    } catch (value) {
      setError(errorText(value));
    }
  };
  return (
    <Dialog wide title={tr('Find Duplicates')} onClose={close}>
      <div className="dialog-body duplicates-body">
        <p className="muted">
          {tr(
            'Searches {folders} for files with identical contents (SHA-256). Links are not followed and nothing is changed by searching.',
            {
              folders: roots.length
                ? roots.map((root) => pathText(root, home)).join(', ')
                : tr('no folder yet'),
            },
          )}
        </p>
        <div className="project-control-row">
          <button disabled={!!running} onClick={() => void choose()}>
            {tr('Choose Folder…')}
          </button>
          {running ? (
            <button onClick={() => void window.viewer.duplicates({ kind: 'cancel', id: running })}>
              {tr('Cancel Search')}
            </button>
          ) : (
            <button className="primary" disabled={!roots.length} onClick={() => void search()}>
              {tr('Find Duplicates')}
            </button>
          )}
        </div>
        {running && <Loading label={tr('Comparing file contents…')} />}
        {error && <p role="alert">{trMessage(error)}</p>}
        {result && (
          <>
            <p role="status">
              {result.groups.length
                ? tr(
                    '{count} of identical files among {scanned} checked; removing the copies frees {formatBytes}.',
                    {
                      count: plural(result.groups.length, 'group'),
                      scanned: result.scanned.toLocaleString(currentLanguage()),
                      formatBytes: formatBytes(reclaimable(result.groups)),
                    },
                  )
                : tr('No identical files among {scanned} checked.', {
                    scanned: result.scanned.toLocaleString(currentLanguage()),
                  })}
              {result.fileLimited && tr(' Search stopped at 100,000 files.')}
              {result.depthLimited && tr(' Folders more than 64 levels deep were skipped.')}
              {result.errors.length > 0 &&
                tr(' {count} couldn’t be read, so some duplicates may be missing.', {
                  count: plural(result.errors.length, 'item'),
                })}
            </p>
            {result.groups.length > 0 && (
              <div className="project-control-row">
                <button onClick={allButOldest}>{tr('Choose All but the Oldest Copy')}</button>
                <button disabled={!chosen.size} onClick={() => setChosen(new Set())}>
                  {tr('Clear Choices')}
                </button>
              </div>
            )}
            <div className="duplicate-groups">
              {result.groups.slice(0, shown).map((group) => (
                <fieldset key={group.hash + group.size} className="duplicate-group">
                  <legend>
                    {tr('{count} identical files · {formatBytes} each', {
                      count: group.files.length,
                      formatBytes: formatBytes(group.size),
                    })}
                  </legend>
                  {groupFolder(group, home) && (
                    <PathLabel className="duplicate-folder muted" path={groupFolder(group, home)} />
                  )}
                  {group.files.map((file) => {
                    const last =
                      !chosen.has(file.path) &&
                      group.files.filter((item) => !chosen.has(item.path)).length === 1;
                    return (
                      <label key={file.path} className="duplicate-file" title={file.path}>
                        <input
                          type="checkbox"
                          checked={chosen.has(file.path)}
                          disabled={last}
                          onChange={() => toggle(group, file.path)}
                        />
                        <PathLabel path={file.path} base={groupFolder(group, home) || undefined} />
                        <small className="muted">{new Date(file.modified).toLocaleString()}</small>
                      </label>
                    );
                  })}
                </fieldset>
              ))}
            </div>
            {result.groups.length > shown && (
              <button onClick={() => setShown(shown + page)}>
                {tr('Show more groups ({value} remaining)', {
                  value: (result.groups.length - shown).toLocaleString(currentLanguage()),
                })}
              </button>
            )}
          </>
        )}
      </div>
      <footer>
        <button onClick={close}>{tr('Close')}</button>
        <button className="danger" disabled={!chosen.size} onClick={() => void review()}>
          {tr('Review moving {size} to Trash · {formatBytes}', {
            size: chosen.size.toLocaleString(currentLanguage()),
            formatBytes: formatBytes(result ? reclaimable(result.groups, chosen) : 0),
          })}
        </button>
      </footer>
    </Dialog>
  );
}
