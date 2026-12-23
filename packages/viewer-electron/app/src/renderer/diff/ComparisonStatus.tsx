import { tr } from '@/domain/language/text';
import { SourceCondition } from '@/domain/comparison/sources';
import { clock } from '@/renderer/ui/comparison/clock';
import type { OutdatedSource, RefreshRecord } from './comparison-session';
import './diff.css';

function refreshText({ at, names, editsKept }: RefreshRecord): string {
  const time = clock(at);
  const [name] = names;
  if (!name) return tr('Up to date · checked at {time}', { time });
  if (editsKept)
    return tr('Your unsaved edits are older than {name} · refreshed at {time}', { name, time });
  return names.length > 1
    ? tr('Both files changed · refreshed at {time}', { time })
    : tr('{name} changed · refreshed at {time}', { name, time });
}

/** What the last refresh brought, at the end of the comparison's toolbar. */
export function RefreshNote({
  refreshed,
  unsavedEdits,
}: {
  refreshed: RefreshRecord;
  unsavedEdits: boolean;
}) {
  const text = refreshText({ ...refreshed, editsKept: refreshed.editsKept && unsavedEdits });
  return (
    <span className="diff-refreshed" role="status" title={text}>
      {text}
    </span>
  );
}

function outdatedText(outdated: readonly OutdatedSource[], unsavedEdits: boolean): string {
  const missing = outdated.filter((source) => source.condition === SourceCondition.Missing);
  if (missing.length > 1)
    return tr(
      'Both files were moved, renamed or deleted, or their disk isn’t connected. The comparison shows the last versions Viewer read.',
    );
  const [source] = missing.length ? missing : outdated;
  const name = source!.name;
  if (source!.condition === SourceCondition.Missing)
    return tr(
      '{name} was moved, renamed or deleted, or its disk isn’t connected. The comparison shows the last version Viewer read.',
      { name },
    );
  if (source!.reason)
    return tr(
      '{name} changed, but Viewer couldn’t read the new version. The comparison shows the older one. {reason}',
      { name, reason: source!.reason },
    );
  return unsavedEdits
    ? tr(
        '{name} changed after you made these edits. Refresh shows its new version and keeps your unsaved edits.',
        { name },
      )
    : tr('{name} changed. The comparison shows the older version.', { name });
}

/** One line over a comparison whose files are not what it shows, and the way to refresh it. */
export function OutdatedLine({
  outdated,
  unsavedEdits,
  refreshing,
  onRefresh,
}: {
  outdated: readonly OutdatedSource[];
  unsavedEdits: boolean;
  refreshing: boolean;
  onRefresh(): void;
}) {
  if (!outdated.length) return null;
  return (
    <p className="inline-warning editing-bar" role="status">
      {outdatedText(outdated, unsavedEdits)}
      <button disabled={refreshing} onClick={onRefresh}>
        {tr('Refresh')}
      </button>
    </p>
  );
}
