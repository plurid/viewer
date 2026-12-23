import { currentLanguage, tr, trMessage } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { FileEntry } from '@/domain/contracts';
import { errorText } from '@/renderer/ui/error-text';
import { formatBytes, kindLabel } from '@/domain/files/entries';
import type { RemoteConnection } from '@/domain/remote/connections';
import type { RemoteInformation } from '@/domain/remote/contracts';
import { displayLocation } from '@/domain/remote/location';
import { Dialog, PathField } from '@/renderer/ui/primitives';
import { fullDate } from '@/renderer/ui/dates';

/** Permission bits as `ls -l` writes them, with their number: `rwxr-xr-x (755)`. */
export function permissionText(bits: number): string {
  const letters = [...'rwxrwxrwx']
    .map((letter, index) => (bits & (0o400 >> index) ? letter : '-'))
    .join('');
  return `${letters} (${(bits & 0o7777).toString(8).padStart(3, '0')})`;
}

/**
 * What a server says of one item, as Get Info shows it for an item on this Mac. SFTP gives the
 * account and the group as numbers, and no creation date. Nothing here changes the item.
 */
export function ServerInformation({
  entry,
  connection,
  onClose,
}: {
  entry: FileEntry;
  connection: RemoteConnection;
  onClose(): void;
}): ReactNode {
  const [information, setInformation] = useState<RemoteInformation>();
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let current = true;
    window.viewer.remoteInformation({ location: entry.path }).then(
      (value) => {
        if (current) setInformation(value);
      },
      (error: unknown) => {
        if (current) setProblem(errorText(error));
      },
    );
    return () => {
      current = false;
    };
  }, [entry.path]);
  const shown = information?.entry ?? entry;
  const { permissions, owner, group, target } = information ?? {};
  return (
    <Dialog title={tr('“{name}” Info', { name: entry.name })} onClose={onClose} closeOnBackdrop>
      <div className="file-information">
        <section aria-label={entry.name}>
          <dl>
            <dt>{entry.name}</dt>
            <dd>
              <PathField
                path={displayLocation(entry.path, connection)}
                label={tr('Copy server path')}
              />
            </dd>
            <dt>{tr('Server')}</dt>
            <dd>{connection.name}</dd>
            <dt>{tr('Kind')}</dt>
            <dd>{kindLabel(shown)}</dd>
            {!shown.directory && (
              <>
                <dt>{tr('Size')}</dt>
                <dd>
                  {tr('{formatBytes} ({size} bytes)', {
                    formatBytes: formatBytes(shown.size),
                    size: shown.size.toLocaleString(currentLanguage()),
                  })}
                </dd>
              </>
            )}
            <dt>{tr('Modified')}</dt>
            <dd>{shown.modified ? fullDate(shown.modified) : '--'}</dd>
            {target && (
              <>
                <dt>{tr('Target')}</dt>
                <dd>
                  <PathField path={target} label={tr('Copy target path')} />
                </dd>
              </>
            )}
            {permissions !== undefined && (
              <>
                <dt>{tr('Permissions')}</dt>
                <dd>{permissionText(permissions)}</dd>
              </>
            )}
            {owner !== undefined && (
              <>
                <dt>{tr('Owner')}</dt>
                <dd>{tr('Account number {owner}', { owner })}</dd>
              </>
            )}
            {group !== undefined && (
              <>
                <dt>{tr('Group')}</dt>
                <dd>{tr('Group number {group}', { group })}</dd>
              </>
            )}
            {(problem || shown.error) && (
              // the whole row: a message never squeezes into the label column
              <dd className="error" role="alert" style={{ gridColumn: '1 / -1' }}>
                {trMessage(problem) || trMessage(shown.error)}
              </dd>
            )}
          </dl>
        </section>
      </div>
      <footer>
        <button onClick={onClose}>{tr('Done')}</button>
      </footer>
    </Dialog>
  );
}
