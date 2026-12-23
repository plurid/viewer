import { tr } from '@/domain/language/text';
import { journalSummary, type JournalRecord } from '@/domain/journal/events';
import type { Workspace } from '@/domain/contracts';
import { IconButton } from '@/renderer/ui/primitives';
import { journalPlaneName } from './JournalEvents';
import { fullDate } from '@/renderer/ui/dates';

export function EventDetails({
  record,
  spaces,
  onClose,
  onTrace,
  onSource,
  onCopy,
}: {
  record: JournalRecord;
  spaces: Workspace[];
  onClose(): void;
  onTrace(): void;
  onSource(): void;
  onCopy(): void;
}) {
  const space = spaces.find((space) => space.id === record.origin.workspaceID);
  const sourceAvailable =
    !!space &&
    (!record.origin.planeID || space.panes.some((pane) => pane.id === record.origin.planeID));
  return (
    <aside className="journal-details" aria-label={tr('Event details')}>
      <header>
        <strong>{journalSummary(record)}</strong>
        <IconButton icon="close" label={tr('Close event details')} onClick={onClose} />
      </header>
      <dl>
        <dt>{tr('Time')}</dt>
        <dd>{fullDate(record.at)}</dd>
        <dt>{tr('Source')}</dt>
        <dd>{tr('{source} · Desktop service', { source: record.source })}</dd>
        <dt>{tr('Outcome')}</dt>
        <dd>{record.phase}</dd>
        {record.durationMs !== undefined && (
          <>
            <dt>{tr('Duration')}</dt>
            <dd>{tr('{durationMs} ms', { durationMs: record.durationMs.toFixed(1) })}</dd>
          </>
        )}
        {record.count !== undefined && (
          <>
            <dt>{tr('Items completed')}</dt>
            <dd>{record.count}</dd>
          </>
        )}
        {record.exitCode !== undefined && (
          <>
            <dt>{tr('Exit code')}</dt>
            <dd>{record.exitCode}</dd>
          </>
        )}
        <dt>{tr('Workspace')}</dt>
        <dd>{space?.name ?? record.origin.workspaceID ?? tr('App')}</dd>
        <dt>{tr('Plane')}</dt>
        <dd>{journalPlaneName(space, record.origin.planeID) || tr('None')}</dd>
        <dt>{tr('Event ID')}</dt>
        <dd className="journal-id">{record.id}</dd>
        <dt>{tr('Trace ID')}</dt>
        <dd className="journal-id">{record.traceID}</dd>
        {record.taskID && (
          <>
            <dt>{tr('Task ID')}</dt>
            <dd className="journal-id">{record.taskID}</dd>
          </>
        )}
        <dt>{tr('Session')}</dt>
        <dd className="journal-id">{record.sessionID}</dd>
      </dl>
      <div className="journal-detail-actions">
        <button type="button" onClick={onTrace}>
          {tr('Show Trace')}
        </button>
        <button type="button" onClick={onSource} disabled={!sourceAvailable}>
          {record.origin.planeID ? tr('Go to Plane') : tr('Go to Workspace')}
        </button>
        <button type="button" onClick={onCopy}>
          {tr('Copy Event ID')}
        </button>
      </div>
      {!sourceAvailable && (
        <p className="journal-note">{tr('The source is no longer open. Its event is kept.')}</p>
      )}
    </aside>
  );
}
