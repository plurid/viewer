import { countedText, tr, trMessage } from '@/domain/language/text';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { useState } from 'react';
import {
  historyNames,
  historySourceSchema,
  type HistorySource,
  type HistoryConnection,
  type AgentSessionSummary,
} from '@/domain/agents/sessions';
import { plural } from '@/domain/plural';
import { PathLabel } from '@/renderer/ui/PathLabel';
import { Empty } from '@/renderer/ui/primitives';
import { briefLimit } from './session-brief';
import { useSessionSelection } from './SessionSelection';
import { SessionRow } from './SessionRow';
import { useSeenTracker } from './seen-tracker';
import { needsAttention, sinceTime } from './session-state';
import { fullTime } from '@/renderer/ui/dates';
import './chat.css';

type Change = 'connect' | 'disconnect' | 'refresh';
export function HistoryControls({
  connections,
  busy,
  change,
}: {
  connections: HistoryConnection[];
  busy: boolean;
  change(action: Change, source: HistorySource): void;
}) {
  return (
    <details className="session-connections">
      <summary>{tr('Local History')}</summary>
      <p className="muted">
        {tr(
          'Show saved conversations on this Mac until you disconnect or quit. Opening a conversation never starts a run.',
        )}
      </p>
      {historySourceSchema.options.map((source) => {
        const name = historyNames[source],
          item = connections.find((c) => c.source === source);
        return (
          <div key={source} className="task-tool-row">
            <div>
              <strong>{name}</strong>
              <small>
                {item
                  ? [
                      plural(item.count, 'session'),
                      item.skipped ? tr('{count} skipped', { count: item.skipped }) : '',
                      item.limited ? tr('Partial list') : '',
                      tr('Checked ') + fullTime(item.checked),
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : source === 'agy'
                    ? tr('Titles and status only')
                    : tr('Recent messages and project folders')}
              </small>
              {item?.warning && <small>{trMessage(item.warning)}</small>}
            </div>
            {item ? (
              <>
                <button
                  disabled={busy}
                  aria-label={tr('Refresh {name}', { name })}
                  onClick={() => change('refresh', source)}
                >
                  {tr('Refresh')}
                </button>
                <button
                  aria-label={tr('Disconnect {name}', { name })}
                  onClick={() => change('disconnect', source)}
                >
                  {tr('Disconnect')}
                </button>
              </>
            ) : (
              <button
                aria-label={tr('Connect {name}', { name })}
                disabled={busy}
                onClick={() => change('connect', source)}
              >
                {tr('Connect…')}
              </button>
            )}
          </div>
        );
      })}
    </details>
  );
}

/** How many of a project's conversations are new, those behind **Show More** included. */
function ProjectNews({ sessions }: { sessions: AgentSessionSummary[] }) {
  const since = sessions.flatMap((session) => session.newSince ?? []);
  if (!since.length) return null;
  return (
    <span className="session-new">
      {countedText(since.length, '{count} new since {time}', '{count} new since {time}', {
        time: sinceTime(Math.min(...since)),
      })}
    </span>
  );
}

const pageSize = 30;
export function ProjectSessions({
  sessions,
  attach,
  open,
  busy,
}: {
  sessions: AgentSessionSummary[];
  attach: boolean;
  open(item: AgentSessionSummary): void;
  busy: boolean;
}) {
  const tracker = useSeenTracker();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [limit, setLimit] = useState(pageSize);
  const tokens = query.toLocaleLowerCase().trim().split(/\s+/);
  const all = sessions.filter((item) => !item.background);
  const needs = all.filter(needsAttention).length;
  const working = all.filter((item) => item.status === 'working').length;
  const selected = sessions.filter((s) => {
    if (filter === 'background' ? !s.background : s.background) return false;
    if (filter === 'attention' && !needsAttention(s)) return false;
    if (filter === 'working' && s.status !== 'working') return false;
    if (filter === 'history' && !s.history) return false;
    if (filter === 'work' && !s.work) return false;
    const content = [s.title, s.directory, s.clientName].join(' ').toLocaleLowerCase();
    return tokens.every((token) => content.includes(token));
  });
  const groups = new Map<string, AgentSessionSummary[]>();
  for (const session of selected
    .slice()
    .sort(
      (a, b) => Number(needsAttention(b)) - Number(needsAttention(a)) || b.updated - a.updated,
    )) {
    const group = groups.get(session.directory) ?? [];
    group.push(session);
    groups.set(session.directory, group);
  }
  const [shown, setShown] = useState<Map<string, number>>(() => new Map());
  const projects = [...groups].sort(([a], [b]) => Number(!a) - Number(!b)).slice(0, limit);
  const selection = useSessionSelection(
    sessions,
    projects.map(([, rows]) => rows),
  );
  return (
    <>
      <div className="session-search">
        <input
          type="search"
          data-autofocus
          aria-label={tr('Find project or conversation')}
          placeholder={tr('Find project or conversation')}
          value={query}
          onChange={(e) => {
            setQuery(e.currentTarget.value);
            setLimit(pageSize);
            setShown(new Map());
          }}
        />
        <ChoiceButton
          label={tr('Show sessions')}
          value={filter}
          choices={[
            { value: 'all', label: tr('Conversations') },
            { value: 'attention', label: tr('Needs attention') },
            { value: 'working', label: tr('Working') },
            { value: 'history', label: tr('Local history') },
            { value: 'work', label: tr('Viewer runs') },
            {
              value: 'background',
              label: tr('Background runs ({value})', { value: sessions.length - all.length }),
            },
          ]}
          onChoose={(value) => {
            setFilter(value);
            setLimit(pageSize);
            setShown(new Map());
          }}
        />
        {!attach && !selection.picked && projects.some(([directory]) => !!directory) && (
          <button onClick={selection.start} disabled={busy}>
            {tr('Catch Up…')}
          </button>
        )}
      </div>
      {selection.action}
      <p className="session-total" role="status">
        {countedText(needs, '{count} session needs attention', '{count} sessions need attention')}
        {tr(' · {working} working · {projects} · {matches}', {
          working,
          projects: plural(groups.size - (groups.has('') ? 1 : 0), 'project'),
          matches: plural(selected.length, 'match', 'matches'),
        })}
      </p>
      {!selected.length && (
        <Empty
          title={tr('No matching sessions')}
          detail={tr('Try another search or change the session filter.')}
        />
      )}
      {projects.map(([directory, rows]) => {
        const count = shown.get(directory) ?? 3;
        const slice = rows.filter(
          (item, index) => index < count || selection.picked?.includes(item.id),
        );
        return (
          <section key={directory} className="session-project">
            <h3>
              {directory ? <PathLabel path={directory} /> : tr('No project reported')}
              <ProjectNews sessions={rows} />
            </h3>
            {slice.map((s) => (
              <SessionRow
                key={s.id}
                session={s}
                tracker={tracker}
                before={
                  selection.picked &&
                  s.directory && (
                    <input
                      type="checkbox"
                      aria-label={tr('Include {title}', { title: s.title })}
                      checked={selection.picked.includes(s.id)}
                      disabled={
                        selection.busy ||
                        (selection.count >= briefLimit && !selection.picked.includes(s.id))
                      }
                      onChange={() => selection.toggle(s.id)}
                    />
                  )
                }
                after={
                  <button disabled={busy || selection.busy} onClick={() => open(s)}>
                    {attach ? tr('Attach') : s.directory ? tr('Open') : tr('Details')}
                  </button>
                }
              />
            ))}
            {rows.length > slice.length && (
              <button
                className="session-more"
                onClick={() => setShown((previous) => new Map(previous).set(directory, count + 50))}
              >
                {tr('Show {min} More', { min: Math.min(50, rows.length - slice.length) })}
              </button>
            )}
          </section>
        );
      })}
      {groups.size > limit && (
        <button className="session-more" onClick={() => setLimit((n) => n + pageSize)}>
          {tr('More Projects')}
        </button>
      )}
    </>
  );
}
