import { tr } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import type { ViewerAPI } from '@/domain/contracts';
import { Icon } from '@/renderer/ui/Icon';
import { PathLabel } from '@/renderer/ui/PathLabel';
import { errorText } from '@/renderer/ui/error-text';
type Grant = Awaited<ReturnType<ViewerAPI['fileAccessList']>>[number];
export function FilePermissions({ error }: { error(message: string): void }) {
  const [grants, setGrants] = useState<Grant[]>([]);
  const [busy, setBusy] = useState('');
  const [loading, setLoading] = useState(true);
  const [visible, setVisible] = useState(50);
  const load = async () => {
    setGrants(await window.viewer.fileAccessList());
  };
  useEffect(() => {
    let live = true;
    void window.viewer
      .fileAccessList()
      .then((grants) => {
        if (live) setGrants(grants);
      })
      .catch((value) => {
        if (live) error(errorText(value));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
    // Loads once when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const choose = async (path?: string) => {
    setBusy(path || 'choose');
    try {
      await window.viewer.chooseFolder(path, true);
      await load();
    } catch (value) {
      error(errorText(value));
    } finally {
      setBusy('');
    }
  };
  return (
    <>
      <p className="settings-note">
        {tr(
          'Choose the folders Viewer may use. Saved permissions last across launches; clipboard and drag permissions last until you quit. Revoking one stops its work and clears its previews and index, though an allowed parent folder still gives access.',
        )}
      </p>
      <div className="settings-actions">
        <button disabled={!!busy} onClick={() => void choose()}>
          {tr('Allow a Folder…')}
        </button>
        <button
          disabled={!!busy || loading}
          onClick={() => void load().catch((value) => error(value.message))}
        >
          {tr('Refresh Permissions')}
        </button>
      </div>
      {loading && (
        <p role="status" className="settings-note">
          {tr('Loading saved permissions…')}
        </p>
      )}
      {!loading && !grants.length && (
        <p className="settings-note">
          {tr('No folder permissions. Direct-download editions use your macOS file permissions.')}
        </p>
      )}
      <div className="file-permissions">
        {grants.slice(0, visible).map((grant) => (
          <div className="file-permission" key={grant.path}>
            <Icon name={grant.directory ? 'folder' : 'file'} />
            <div>
              <strong className="model-endpoint">
                <PathLabel path={grant.path} />
              </strong>
              <small className="muted">
                {grant.session && grant.status !== 'revoking'
                  ? tr('Clipboard or drag permission · until Quit')
                  : grant.status === 'active'
                    ? tr('In use')
                    : grant.status === 'revoking'
                      ? tr('Access stopped; the revoke isn’t saved yet')
                      : grant.status === 'unavailable'
                        ? tr('Folder not found; choose it again to restore access')
                        : tr('Saved permission')}
              </small>
            </div>
            <div className="settings-actions">
              <button
                disabled={!!busy}
                onClick={() =>
                  void choose(
                    grant.directory ? grant.path : grant.path.slice(0, grant.path.lastIndexOf('/')),
                  )
                }
              >
                {tr('Choose Again…')}
              </button>
              <button
                disabled={!!busy}
                onClick={async () => {
                  setBusy(grant.path);
                  try {
                    await window.viewer.fileAccessRevoke(grant.path);
                    await load();
                  } catch (value) {
                    error(errorText(value));
                    await load().catch(() => {});
                  } finally {
                    setBusy('');
                  }
                }}
              >
                {busy === grant.path ? tr('Stopping work…') : tr('Revoke')}
              </button>
            </div>
          </div>
        ))}
      </div>
      {visible < grants.length && (
        <div className="settings-actions">
          <button onClick={() => setVisible((count) => count + 50)}>
            {tr('Show more permissions ({count} remaining)', { count: grants.length - visible })}
          </button>
        </div>
      )}
    </>
  );
}
