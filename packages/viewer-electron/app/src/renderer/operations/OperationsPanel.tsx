import { currentLanguage, tr, trMessage } from '@/domain/language/text';
import { useEffect, useRef, useState } from 'react';
import type { OperationJob } from '@/domain/contracts';
import { ConflictPrompt } from './ConflictPrompt';
import { baseName } from '@/domain/workspaces/planes';
import { formatBytes } from '@/domain/files/entries';
import { copyPaths, copyText, report, setOperationsOpen, useViewer } from '@/renderer/state/store';
import { IconButton } from '@/renderer/ui/primitives';
import { Icon } from '@/renderer/ui/Icon';
import { Panel } from '@/renderer/ui/Panel';
import { PathLabel, useHome } from '@/renderer/ui/PathLabel';
import { homeText, pathWholeText } from '@/domain/files/path-label';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import { useRemoteLabels } from '@/renderer/ui/remote-labels';
import { dialogOpen } from '@/renderer/ui/modal';
import { canPause, isActiveJob } from '@/domain/operations/jobs';
import { plural } from '@/domain/plural';
import { operationLabel, statusLabel } from '@/renderer/ui/status-labels';
import { aboutDuration } from '@/domain/operations/transfer-pace';
import { jobPace, wholeSize } from '@/renderer/state/transfer-pace';

/** A job by its menu name: a move to a server's Trash is not one to the Trash of this Mac. */
function jobLabel(job: OperationJob): string {
  const onServer = job.kind === 'trash' && job.sources.some(hasRemoteLocationScheme);
  return onServer ? tr('Move to Server Trash') : operationLabel(job.kind);
}

/**
 * A copy or a move with an end on a server: File Operations names the place each item comes from
 * and the folder it goes to, as `al@build:/srv/site/notes.txt`.
 */
function transferPlaces(job: OperationJob): { from: string; to: string } | undefined {
  if ((job.kind !== 'copy' && job.kind !== 'move') || !job.destination) return undefined;
  if (![...job.sources, job.destination].some(hasRemoteLocationScheme)) return undefined;
  return { from: job.current || job.sources[0] || '', to: job.destination };
}

/** The item a job is at, or will begin with; once it has ended, where its items went. */
function shownPlace(job: OperationJob): string {
  const first = job.sources[0] ?? '';
  const ended = job.destination || first;
  return job.current || (isActiveJob(job) ? first || ended : ended);
}

/** A copy its folder refused can be asked for once more, until that has been done or is running. */
function canCopyAsAdministrator(job: OperationJob, jobs: readonly OperationJob[]): boolean {
  if (!job.refused?.length || isActiveJob(job)) return false;
  return !jobs.some(
    (other) =>
      other.kind === 'admin-copy' &&
      other.destination === job.destination &&
      (isActiveJob(other) || other.status === 'completed') &&
      job.refused!.every((file) => other.sources.includes(file)),
  );
}

/** How far a job is: of its whole size once that is known, or by its items. */
export function jobFraction(job: OperationJob): number {
  const whole = wholeSize(job);
  const fraction =
    job.progress ?? (whole ? job.bytesDone / whole : job.itemsDone / Math.max(job.itemsTotal, 1));
  return Math.min(1, Math.max(0, fraction));
}

/**
 * The line below a job's bar: its items, and a copy's bytes. A running copy adds its speed and
 * the time left, “1.2 GB of 3 GB · 48 MB/s · about 40 seconds left”, and one item is not counted.
 */
export function progressLine(job: OperationJob): string {
  const items = tr('{done} of {total}', {
    done: job.itemsDone.toLocaleString(currentLanguage()),
    total: plural(job.itemsTotal, 'item'),
  });
  if (job.bytesDone <= 0) return items;
  const bytes = formatBytes(job.bytesDone);
  if (job.status === 'completed') return tr('{items} · {bytes} transferred', { items, bytes });
  const whole = wholeSize(job) ?? (transferPlaces(job) ? job.bytesTotal : 0);
  const done =
    whole > 0 ? tr('{done} of {total}', { done: bytes, total: formatBytes(whole) }) : bytes;
  const pace = jobPace(job);
  if (!pace) return tr('{items} · {bytes} transferred', { items, bytes: done });
  return [
    ...(job.itemsTotal === 1 ? [] : [items]),
    done,
    `${formatBytes(Math.round(pace.speed))}/s`,
    ...(pace.secondsLeft === undefined
      ? []
      : [tr('{duration} left', { duration: aboutDuration(pace.secondsLeft) })]),
  ].join(' · ');
}

export function OperationsPanel() {
  const jobs = useViewer((state) => state.jobs);
  const open = useViewer((state) => state.operationsOpen);
  const history = useViewer((state) => state.operationsHistory);
  const visibleJobs = jobs
    .filter((job) => isActiveJob(job) || (!job.dismissed && (history || job.status === 'failed')))
    .toSorted((a, b) => Number(b.status === 'collision') - Number(a.status === 'collision'));
  const finished = jobs.filter((job) => !job.dismissed && !isActiveJob(job));
  const [clearing, setClearing] = useState(false);
  const home = useHome();
  // a job on a server names its places as the window shows them, never by Viewer's own form
  const servers = useRemoteLabels(
    visibleJobs.some((job) =>
      [job.recovery?.source, job.recovery?.destination, job.recovery?.staging].some(
        (file) => !!file && hasRemoteLocationScheme(file),
      ),
    ),
  );
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    // the first button that can take the keyboard: a disabled one would leave Escape nowhere to go
    panel.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    const close = (event: PointerEvent) => {
      if (
        !panel.current?.contains(event.target as Node) &&
        !dialogOpen() &&
        !(event.target as HTMLElement).closest('.operations-button')
      )
        setOperationsOpen(false);
    };
    window.addEventListener('pointerdown', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      if (!dialogOpen() && previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open]);
  if (!open) return null;
  return (
    <Panel
      ref={panel}
      className="operations-panel"
      label={tr('File Operations')}
      role="dialog"
      title={tr('File Operations')}
      actions={
        <button
          disabled={clearing || !finished.length}
          onClick={() => {
            setClearing(true);
            void window.viewer
              .dismissJobs(finished.map((job) => job.id))
              .catch(report)
              .finally(() => setClearing(false));
          }}
        >
          {tr('Clear Finished')}
        </button>
      }
      onClose={() => setOperationsOpen(false)}
      closeLabel={tr('Close operations')}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !dialogOpen()) {
          event.preventDefault();
          event.stopPropagation();
          setOperationsOpen(false);
        }
      }}
    >
      {!visibleJobs.length && (
        <p className="muted panel-empty">{tr('No recent file operations.')}</p>
      )}
      {visibleJobs.map((job) => (
        <section
          className={`operation operation-${job.status}${job.paused ? ' operation-paused' : ''}`}
          key={job.id}
        >
          <div className="operation-title">
            <Icon
              name={
                job.kind === 'trash'
                  ? 'trash'
                  : job.kind === 'rename'
                    ? 'rename'
                    : job.kind === 'move'
                      ? 'move'
                      : job.kind === 'convert'
                        ? 'image'
                        : 'copy'
              }
            />
            <strong>{jobLabel(job)}</strong>
            <span className="muted">{statusLabel(job.paused ? 'paused' : job.status)}</span>
            {canPause(job) && (
              <IconButton
                icon={job.paused ? 'play' : 'pause'}
                label={job.paused ? tr('Resume operation') : tr('Pause operation')}
                onClick={() => {
                  void window.viewer.pauseJob(job.id, !job.paused).catch(report);
                }}
              />
            )}
            {isActiveJob(job) && (
              <IconButton
                icon="close"
                label={tr('Cancel operation')}
                onClick={() => {
                  void window.viewer.cancelJob(job.id).catch(report);
                }}
              />
            )}
          </div>
          {transferPlaces(job) ? (
            <p className="operation-places">
              <PathLabel path={transferPlaces(job)!.from} />
              <span className="muted"> {tr('to{place}', { place: '' })} </span>
              <PathLabel path={transferPlaces(job)!.to} />
            </p>
          ) : (
            <p>
              <PathLabel path={shownPlace(job)} />
            </p>
          )}
          {['queued', 'running'].includes(job.status) && (
            <progress max={1} value={jobFraction(job)} />
          )}
          <div className="operation-count muted">
            {job.detail && <span>{homeText(job.detail, home)} · </span>}
            {progressLine(job)}
            {job.errorCount > 0 && ` · ${plural(job.errorCount, 'error')}`}
          </div>
          {job.collision && (
            <ConflictPrompt key={job.revision} job={job} collision={job.collision} />
          )}
          {job.errors.map((error, index) => (
            <p className="error" key={index}>
              {baseName(error.path)}: {homeText(trMessage(error.message), home)}
            </p>
          ))}
          {canCopyAsAdministrator(job, jobs) && (
            <button
              onClick={() => {
                void window.viewer
                  .operate({
                    kind: 'admin-copy',
                    sources: job.refused!,
                    destination: job.destination,
                  })
                  .catch(report);
              }}
            >
              {tr('Copy as Administrator…')}
            </button>
          )}
          {job.recovery && (
            <div className="operation-recovery">
              <strong>{tr('Recovery paths')}</strong>
              {[
                [tr('Source'), job.recovery.source],
                [tr('Destination'), job.recovery.destination],
                [tr('Temporary copy'), job.recovery.staging],
              ]
                .filter(([, file]) => file)
                .map(([label, file]) => (
                  <p key={label}>
                    <span className="muted">{label}: </span>
                    <PathLabel path={file!} layout="wrap" />
                  </p>
                ))}
              <button
                onClick={() => {
                  const files = [
                    job.recovery!.source,
                    job.recovery!.destination,
                    job.recovery!.staging,
                  ].filter((file): file is string => !!file);
                  const copied = files.some(hasRemoteLocationScheme)
                    ? copyText(files.map((file) => pathWholeText(file, servers)).join('\n'))
                    : copyPaths(files);
                  void copied.catch(report);
                }}
              >
                {tr('Copy Recovery Paths')}
              </button>
            </div>
          )}
          {job.undoable && (
            <button
              onClick={() => {
                void window.viewer.undo(job.id).catch(report);
              }}
            >
              {tr('Undo {jobLabel}', { jobLabel: jobLabel(job) })}
            </button>
          )}
        </section>
      ))}
    </Panel>
  );
}
