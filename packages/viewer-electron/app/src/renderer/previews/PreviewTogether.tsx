import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useMemo, useState } from 'react';
import { baseName } from '@/domain/workspaces/planes';
import { getState, quickPreview } from '@/renderer/state/store';
import { FileName } from '@/renderer/ui/FileName';
import { Dialog } from '@/renderer/ui/primitives';
import { useWorkspace } from '@/renderer/workspace/context';
import { PreviewHost } from './PreviewHost';
import { ComparisonViews } from './comparison';
import { choosePreview } from './registry';
import type { FileEntry } from '@/domain/contracts';

type Session = NonNullable<ReturnType<typeof getState>['quickPreview']>;
export function PreviewTogether({ session }: { session: Session }) {
  const workspace = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [linked, setLinked] = useState(false);
  const [files, setFiles] = useState<FileEntry[]>([]);
  const { paths, paneID } = session;
  const { views, tiles } = useMemo(() => {
    const views = new ComparisonViews();
    return { views, tiles: paths.map((_, index) => views.tile(index)) };
  }, [paths]);
  useEffect(() => {
    let current = true;
    setLinked(false);
    setError('');
    setFiles([]);
    Promise.all(paths.map((path) => window.viewer.stat(path)))
      .then((entries) => {
        if (!current) return;
        if (entries.some((file) => file.kind !== 'file'))
          throw new Error(tr('Choose regular files to keep in space.'));
        setFiles(entries);
      })
      .catch((reason) => {
        if (current) setError(String(reason));
      });
    return () => {
      current = false;
    };
  }, [paths]);
  const families = files.map((file) => {
    const kind = choosePreview(file).id;
    return kind === 'rendered-image' || kind === 'jxl' ? 'image' : kind;
  });
  const compatible = families.filter(
    (kind, index) => ['pdf', 'model', 'image'].includes(kind) && families.indexOf(kind) !== index,
  );
  const close = () => quickPreview(null);
  async function keep() {
    if (!paneID || busy) return;
    setBusy(true);
    try {
      const latest = await Promise.all(paths.map((path) => window.viewer.stat(path)));
      if (getState().quickPreview !== session) return;
      if (
        latest.some(
          (file, i) =>
            file.kind !== 'file' ||
            file.identity !== files[i]?.identity ||
            file.modified !== files[i]?.modified ||
            file.size !== files[i]?.size,
        )
      )
        throw new Error(tr('A file changed. Select the files again.'));
      window.dispatchEvent(new Event('viewer-preview-flush'));
      const id = workspace.keepTogether(paneID, session.workspaceID, latest, views.positions());
      close();
      requestAnimationFrame(() => workspace.focusPane(id, { activate: true, frame: false }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      wide
      className="quick-preview-dialog comparison-dialog"
      title={tr('Preview Together')}
      onClose={close}
    >
      <div className="comparison-grid">
        {paths.map((path, index) => (
          <section
            key={path}
            tabIndex={0}
            aria-label={baseName(path)}
            className="comparison-cell"
            onPointerDownCapture={() => {
              views.leader = index;
            }}
            onWheelCapture={() => {
              views.leader = index;
            }}
            onFocusCapture={() => {
              views.leader = index;
            }}
          >
            <strong title={path}>
              <FileName name={baseName(path)} />
            </strong>
            <PreviewHost path={path} comparison={tiles[index]} renderFooter={() => null} />
          </section>
        ))}
      </div>
      <footer>
        {compatible.length > 0 && (
          <label title={tr('Match pages, image zoom and pan, or 3D orientation')}>
            <input
              type="checkbox"
              checked={linked}
              onChange={(event) => {
                views.sync(event.target.checked);
                setLinked(event.target.checked);
              }}
            />{' '}
            {tr('Sync views')}
          </label>
        )}
        {error && <span role="alert">{trMessage(error)}</span>}
        <button onClick={close}>{tr('Done')}</button>
        <button
          className="primary"
          disabled={busy || !paneID || files.length !== paths.length}
          onClick={() => void keep()}
        >
          {tr('Keep in Space')}
        </button>
      </footer>
    </Dialog>
  );
}
