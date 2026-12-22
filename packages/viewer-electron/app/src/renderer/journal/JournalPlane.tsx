/*
 * THESIS: Inspect an action's lifecycle and return directly to its source plane.
 * OWN-WORLD: Viewer's shared theme, compact controls, tabular rows and plain detail inspector.
 * STORY: Filter activity, pause to inspect, follow one trace, then return to work.
 * First viewport: Two compact filter rows above events; selection opens adjacent details.
 * FORM: Operate-mode extension of existing file/server planes; no new visual identity.
 * FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review,
 * the verdict, DESIGN.md, and every shipping raster carrying its provenance.
 */
import { currentLanguage, tr, trMessage } from '@/domain/language/text';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { JournalPane as Pane } from '@/domain/contracts';
import {
  journalFilterSchema,
  journalWindow,
  journalSources,
  type JournalExportPreview,
  type JournalFilter,
  type JournalRecord,
} from '@/domain/journal/events';
import { errorText } from '@/renderer/ui/error-text';
import {
  activeWorkspace,
  copyText,
  getState,
  switchWorkspace,
  updatePane,
  useViewer,
} from '@/renderer/state/store';
import { useWorkspace } from '@/renderer/workspace/context';
import { ChoiceButton, MenuButton } from '@/renderer/ui/ChoiceMenu';
import { Empty, IconButton, NameDialog } from '@/renderer/ui/primitives';
import { JournalSession } from './session';
import { JournalEvents, journalPlaneName } from './JournalEvents';
import { EventDetails } from './EventDetails';
import { ExportDialog } from './ExportDialog';
import { plural } from '@/domain/plural';
import './journal.css';

const presets: { value: string; label: string; filter: JournalFilter }[] = [
  { value: 'all', label: tr('All activity'), filter: {} },
  { value: 'errors', label: tr('Errors'), filter: { level: 'error' } },
  { value: 'waiting', label: tr('Waiting for a decision'), filter: { phase: 'waiting' } },
  { value: 'files', label: tr('File operations'), filter: { source: 'files' } },
  { value: 'git', label: tr('Git'), filter: { source: 'git' } },
  { value: 'chat', label: tr('Chat requests'), filter: { source: 'chat' } },
  { value: 'server', label: tr('Local servers'), filter: { source: 'server' } },
  { value: 'workspace', label: tr('Workspace saves'), filter: { source: 'workspace' } },
];

const dateInput = (value?: number) =>
  value === undefined
    ? ''
    : new Date(value - new Date(value).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export default function JournalPlane({ pane, active }: { pane: Pane; active: boolean }) {
  const workspace = useWorkspace();
  const spaces = useViewer((state) => state.saved.workspaces);
  const [session] = useState(() => new JournalSession(window.viewer, pane.filter));
  const snapshot = useSyncExternalStore(session.subscribe, session.snapshot);
  const [selected, setSelected] = useState<JournalRecord>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [naming, setNaming] = useState(false);
  const [preview, setPreview] = useState<JournalExportPreview>();
  const [timeRange, setTimeRange] = useState(false);
  const filterKey = JSON.stringify(journalFilterSchema.parse(pane.filter));
  const { filter, page, following } = snapshot;
  const followLabel = following
    ? tr('Following live')
    : snapshot.unseen
      ? tr('{value} new · Show Latest', { value: snapshot.unseen > 999 ? '999+' : snapshot.unseen })
      : tr('Paused · Resume');
  const scope = spaces.find((space) => space.id === filter.workspaceID);
  const saved = pane.savedFilters ?? [];

  useEffect(() => {
    if (active) return session.connect();
  }, [active, session]);
  useEffect(() => {
    if (filterKey !== JSON.stringify(session.snapshot().filter))
      session.setFilter(JSON.parse(filterKey));
  }, [filterKey, session]);

  const change = (next: JournalFilter) => {
    const valid = journalFilterSchema.safeParse(next);
    if (!valid.success) {
      setError(
        tr('The end of the time range must follow its start. The previous results are kept.'),
      );
      return;
    }
    setError('');
    setSelected(undefined);
    session.setFilter(valid.data);
    updatePane(pane.id, { filter: valid.data });
  };

  const perform = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  const goSource = () =>
    perform(async () => {
      if (!selected?.origin.workspaceID) return;
      const target = selected.origin;
      await switchWorkspace(target.workspaceID!);
      if (activeWorkspace().id !== target.workspaceID) return; // Its independent window was focused.
      if (target.planeID) {
        if (!activeWorkspace().panes.some((pane) => pane.id === target.planeID))
          throw new Error(tr('The source plane has closed. Its event is kept.'));
        workspace.focusPane(target.planeID, { activate: true });
      }
    });

  return (
    <section className="journal-plane" aria-label={tr('Journal')}>
      <div className="journal-filterbar">
        <input
          type="search"
          aria-label={tr('Search Journal')}
          placeholder={tr('Search events or IDs')}
          maxLength={200}
          value={filter.search ?? ''}
          onChange={(event) => change({ ...filter, search: event.target.value || undefined })}
        />
        <ChoiceButton
          label={tr('Event source')}
          value={filter.source ?? 'all'}
          choices={[
            { value: 'all', label: tr('All sources') },
            ...journalSources.map((value) => ({
              value,
              label:
                value === 'chat'
                  ? tr('Chat')
                  : value === 'git'
                    ? tr('Git')
                    : value[0]!.toUpperCase() + value.slice(1),
            })),
          ]}
          onChoose={(value) =>
            change({
              ...filter,
              source: value === 'all' ? undefined : (value as JournalFilter['source']),
            })
          }
        />
        <ChoiceButton
          label={tr('Event severity')}
          value={filter.level ?? 'all'}
          choices={[
            { value: 'all', label: tr('All levels') },
            { value: 'info', label: tr('Info') },
            { value: 'warning', label: tr('Warning') },
            { value: 'error', label: tr('Error') },
          ]}
          onChoose={(value) =>
            change({
              ...filter,
              level: value === 'all' ? undefined : (value as JournalFilter['level']),
            })
          }
        />
        <ChoiceButton
          label={tr('Event time range')}
          value={
            filter.lastMinutes
              ? String(filter.lastMinutes)
              : timeRange || filter.since !== undefined || filter.until !== undefined
                ? 'range'
                : 'all'
          }
          choices={[
            { value: 'all', label: tr('All time') },
            { value: '15', label: tr('Last 15 minutes') },
            { value: '60', label: tr('Last hour') },
            { value: '1440', label: tr('Last 24 hours') },
            { value: 'range', label: tr('Time range…') },
          ]}
          onChoose={(value) => {
            setTimeRange(value === 'range');
            if (value === 'range') {
              if (filter.lastMinutes) change(journalWindow(filter));
              return;
            }
            change({
              ...filter,
              until: undefined,
              since: undefined,
              lastMinutes:
                value === 'all' ? undefined : (Number(value) as JournalFilter['lastMinutes']),
            });
          }}
        />
        <IconButton
          icon="refresh"
          label={tr('Refresh Journal')}
          disabled={snapshot.loading || busy}
          onClick={() => {
            void session.refresh();
          }}
        />
      </div>
      <div className="journal-scopebar">
        <ChoiceButton
          label={tr('Journal workspace')}
          value={filter.workspaceID ?? 'all'}
          choices={[
            { value: 'all', label: tr('All workspaces') },
            ...spaces.map((space) => ({ value: space.id, label: space.name })),
            ...(!scope && filter.workspaceID
              ? [{ value: filter.workspaceID, label: tr('Closed workspace') }]
              : []),
          ]}
          onChoose={(value) =>
            change({
              ...filter,
              workspaceID: value === 'all' ? undefined : value,
              planeID: undefined,
            })
          }
        />
        <ChoiceButton
          label={tr('Journal plane')}
          value={filter.planeID ?? 'all'}
          disabled={!scope}
          choices={[
            { value: 'all', label: tr('All planes') },
            ...(scope?.panes.map((pane) => ({
              value: pane.id,
              label: journalPlaneName(scope, pane.id),
            })) ?? []),
            ...(filter.planeID && !scope?.panes.some((pane) => pane.id === filter.planeID)
              ? [{ value: filter.planeID, label: tr('Closed plane') }]
              : []),
          ]}
          onChoose={(value) => change({ ...filter, planeID: value === 'all' ? undefined : value })}
        />
        {/* an action menu: it applies a set of filters and keeps no value of its own */}
        <MenuButton
          label={tr('Filters')}
          className="journal-filters"
          items={[...presets, ...saved.map((item) => ({ value: item.id, label: item.name }))]}
          onChoose={(value) => {
            const item =
              presets.find((item) => item.value === value) ??
              saved.find((item) => item.id === value);
            if (item) {
              setTimeRange(false);
              change(item.filter);
            }
          }}
        />
        <IconButton
          icon="plus"
          label={tr('Save Journal filters')}
          disabled={saved.length >= 20}
          onClick={() => setNaming(true)}
        />
        <IconButton
          icon="close"
          label={tr('Clear Journal filters')}
          disabled={!Object.values(filter).some(Boolean)}
          onClick={() => {
            setTimeRange(false);
            change({});
          }}
        />
        <span className="journal-control-space" />
        <button
          type="button"
          aria-pressed={following}
          className="journal-follow"
          onClick={() => (following ? session.pause() : session.follow())}
        >
          {/* every label it can show shares one cell, so new events never change its width */}
          {[
            followLabel,
            ...[
              tr('Following live'),
              tr('Paused · Resume'),
              tr('{value} new · Show Latest', { value: '999+' }),
            ].filter((label) => label !== followLabel),
          ].map((label, index) => (
            <span key={label} aria-hidden={index > 0 || undefined}>
              {label}
            </span>
          ))}
        </button>
        <button
          type="button"
          disabled={busy || snapshot.loading || !page?.matched || !!snapshot.error}
          onClick={() => {
            void perform(async () => {
              setPreview(
                await window.viewer.journalExportPreview({
                  filter: snapshot.pageFilter ?? filter,
                  through: page!.through,
                }),
              );
            });
          }}
        >
          {tr('Export…')}
        </button>
      </div>
      {timeRange && (
        <div className="journal-time-range">
          <label>
            {tr('From')}{' '}
            <input
              type="datetime-local"
              aria-label={tr('Journal from time')}
              value={dateInput(filter.since)}
              onChange={(event) =>
                change({
                  ...filter,
                  since: event.target.value ? new Date(event.target.value).getTime() : undefined,
                })
              }
            />
          </label>
          <label>
            {tr('Until')}{' '}
            <input
              type="datetime-local"
              aria-label={tr('Journal until time')}
              value={dateInput(filter.until)}
              onChange={(event) =>
                change({
                  ...filter,
                  until: event.target.value ? new Date(event.target.value).getTime() : undefined,
                })
              }
            />
          </label>
          <IconButton
            icon="close"
            label={tr('Hide time range controls')}
            onClick={() => setTimeRange(false)}
          />
        </div>
      )}
      {filter.traceID && (
        <div className="journal-trace-filter">
          <span>
            {tr('Trace')} <code>{filter.traceID}</code>
          </span>
          <IconButton
            icon="close"
            label={tr('Clear trace filter')}
            onClick={() => change({ ...filter, traceID: undefined })}
          />
        </div>
      )}
      {(error || snapshot.error) && (
        <p className="journal-error" role="alert">
          {trMessage(error) || trMessage(snapshot.error)}
        </p>
      )}
      {page && (page.status.state !== 'ready' || page.status.dropped > 0) && (
        <p className="journal-notice" role="status">
          {page.status.state === 'full'
            ? tr(
                'Journal is full. Export its events, then move its history to the Trash to record again. ',
              )
            : page.status.state === 'unavailable'
              ? tr(
                  'Journal can’t record right now. Its history is kept, and everything else works. ',
                )
              : page.status.state === 'clearing'
                ? tr('Waiting for your choice about the history. ')
                : ''}
          {page.status.dropped > 0
            ? page.status.dropped === 1
              ? tr('{count} wasn’t recorded this session.', {
                  count: plural(page.status.dropped, 'event'),
                })
              : tr('{count} weren’t recorded this session.', {
                  count: plural(page.status.dropped, 'event'),
                })
            : ''}
        </p>
      )}
      <div className="journal-content">
        <div className="journal-event-area">
          {page?.records.length ? (
            <JournalEvents
              records={page.records}
              spaces={spaces}
              selected={selected?.id}
              onSelect={setSelected}
              onPause={() => session.pause()}
            />
          ) : (
            <Empty
              icon="clock"
              title={
                snapshot.loading && !page
                  ? tr('Loading Journal…')
                  : Object.values(filter).some(Boolean)
                    ? tr('No matching events')
                    : tr('No activity recorded yet')
              }
              detail={tr(
                'File operations, Git, Chat, workspace saves and local server actions appear here.',
              )}
            />
          )}
          {page?.nextBefore && (
            <button
              type="button"
              className="journal-older"
              disabled={snapshot.loading}
              onClick={() => {
                void session.older();
              }}
            >
              {tr('Load Older Events')}
            </button>
          )}
        </div>
        {selected && (
          <EventDetails
            record={selected}
            spaces={spaces}
            onClose={() => setSelected(undefined)}
            onTrace={() => change({ traceID: selected.traceID })}
            onSource={() => {
              void goSource();
            }}
            onCopy={() => {
              void perform(() => copyText(selected.id));
            }}
          />
        )}
      </div>
      <footer className="journal-footer">
        <span aria-live="polite">
          {page
            ? tr('{count} of {count2}', {
                count: page.records.length.toLocaleString(currentLanguage()),
                count2: plural(page.matched, 'event'),
              })
            : tr('Opening local history')}
        </span>
        <button
          type="button"
          disabled={busy || !page || page.status.state === 'clearing'}
          onClick={() => {
            void perform(async () => {
              if (await window.viewer.journalClear()) {
                setSelected(undefined);
                session.follow();
              }
            });
          }}
        >
          {tr('Move History to Trash…')}
        </button>
      </footer>
      {preview && <ExportDialog preview={preview} onClose={() => setPreview(undefined)} />}
      {naming && (
        <NameDialog
          title={tr('Save Journal Filters')}
          action={tr('Save')}
          maxLength={80}
          onClose={() => setNaming(false)}
          onSubmit={(name) => {
            if (
              !getState().saved.workspaces.some((space) =>
                space.panes.some((item) => item.id === pane.id),
              )
            )
              return;
            updatePane(pane.id, {
              savedFilters: [
                ...saved,
                { id: crypto.randomUUID(), name: name.trim(), filter: { ...filter } },
              ],
            });
          }}
        />
      )}
    </section>
  );
}
