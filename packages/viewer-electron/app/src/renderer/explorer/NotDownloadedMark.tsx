import { tr } from '@/domain/language/text';
import type { FileEntry } from '@/domain/contracts';
import { Icon } from '@/renderer/ui/Icon';

export const notDownloadedLabel = tr('Not downloaded to this Mac');

/** A cloud beside the name of an item whose contents are still with iCloud or its provider. */
export function NotDownloadedMark({ entry }: { entry: FileEntry }) {
  if (!entry.notDownloaded) return null;
  return (
    <span
      className="not-downloaded"
      role="img"
      aria-label={notDownloadedLabel}
      title={notDownloadedLabel}
    >
      <Icon name="cloud" size={13} />
    </span>
  );
}
