import { useState } from 'react';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import { tr } from '@/domain/language/text';
import type { LockedArchive } from '@/renderer/commands/archives';
import { extractArchives } from '@/renderer/commands/archives';
import { ArchivePasswordDialog } from '@/renderer/explorer/ArchivePasswordDialog';
import { report } from '@/renderer/state/store';
import type { PreviewContext } from './contracts';

/**
 * Extracts the previewed file beside itself, and asks for its password when it needs one. Nothing
 * for a file that is not on this Mac: an entry of another archive, an attachment, a server's file.
 */
export function ExtractHere({
  context: { resource, signal, openInApp },
}: {
  context: PreviewContext;
}) {
  const [locked, setLocked] = useState<LockedArchive[]>();
  if (!openInApp || hasRemoteLocationScheme(resource.entry.path)) return null;
  const extract = async () => {
    const waiting = await extractArchives([resource.entry]);
    if (!signal.aborted && waiting.length) setLocked(waiting);
  };
  return (
    <>
      <button type="button" onClick={() => void extract().catch(report)}>
        {tr('Extract Here…')}
      </button>
      {locked && <ArchivePasswordDialog archives={locked} onClose={() => setLocked(undefined)} />}
    </>
  );
}
