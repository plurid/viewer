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
import { sessionState } from './session-state';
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
      <summary>Local History</summary>
      <p className="muted">
        Show saved conversations on this Mac until you disconnect or quit. Opening a conversation
        never starts a run.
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
                      item.skipped ? item.skipped + ' skipped' : '',
                      item.limited ? 'Partial list' : '',
                      'Checked ' + new Date(item.checked).toLocaleTimeString(),
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : source === 'agy'
                    ? 'Titles and status only'
                    : 'Recent messages and project folders'}
              </small>
              {item?.warning && <small>{item.warning}</small>}
            </div>
            {item ? (
              <>
                <button
                  disabled={busy}
                  aria-label={'Refresh ' + name}
                  onClick={() => change('refresh', source)}
                >
                  Refresh
                </button>
                <button
                  aria-label={'Disconnect ' + name}
                  onClick={() => change('disconnect', source)}
                >
                  Disconnect
                </button>
              </>
            ) : (
              <button
                aria-label={'Connect ' + name}
                disabled={busy}
                onClick={() => change('connect', source)}
              >
                Connect…
              </button>
            )}
          </div>
        );
      })}
    </details>
  );
}

const attention = (item: AgentSessionSummary) =>
  item.status === 'waiting' || item.status === 'failed';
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
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [limit, setLimit] = useState(pageSize);
  const tokens = query.toLocaleLowerCase().trim().split(/\s+/);
  const all = sessions.filter((item) => !item.background);
  const needs = all.filter(attention).length;
  const working = all.filter((item) => item.status === 'working').length;
  const selected = sessions.filter((s) => {
    if (filter === 'background' ? !s.background : s.background) return false;
    if (filter === 'attention' && !attention(s)) return false;
    if (filter === 'working' && s.status !== 'working') return false;
    if (filter === 'history' && !s.history) return false;
    if (filter === 'work' && !s.work) return false;
    const content = [s.title, s.directory, s.clientName].join(' ').toLocaleLowerCase();
    return tokens.every((token) => content.includes(token));
  });
  const groups = new Map<string, AgentSessionSummary[]>();
  for (const session of selected
    .slice()
    .sort((a, b) => Number(attention(b)) - Number(attention(a)) || b.updated - a.updated)) {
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
          aria-label="Find project or conversation"
          placeholder="Find project or conversation"
          value={query}
          onChange={(e) => {
            setQuery(e.currentTarget.value);
            setLimit(pageSize);
            setShown(new Map());
          }}
        />
        <ChoiceButton
          label="Show sessions"
          value={filter}
          choices={[
            { value: 'all', label: 'Conversations' },
            { value: 'attention', label: 'Needs attention' },
            { value: 'working', label: 'Working' },
            { value: 'history', label: 'Local history' },
            { value: 'work', label: 'Viewer runs' },
            {
              value: 'background',
              label: 'Background runs (' + (sessions.length - all.length) + ')',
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
            Catch Up…
          </button>
        )}
      </div>
      {selection.action}
      <p className="session-total" role="status">
        {plural(needs, 'session')} {needs === 1 ? 'needs' : 'need'} attention · {working} working ·{' '}
        {plural(groups.size - (groups.has('') ? 1 : 0), 'project')} ·{' '}
        {plural(selected.length, 'match', 'matches')}
      </p>
      {!selected.length && (
        <Empty
          title="No matching sessions"
          detail="Try another search or change the session filter."
        />
      )}
      {projects.map(([directory, rows]) => {
        const count = shown.get(directory) ?? 3;
        const slice = rows.filter(
          (item, index) => index < count || selection.picked?.includes(item.id),
        );
        return (
          <section key={directory} className="session-project">
            <h3>{directory ? <PathLabel path={directory} /> : 'No project reported'}</h3>
            {slice.map((s) => (
              <div className="task-tool-row" key={s.id}>
                {selection.picked && s.directory && (
                  <input
                    type="checkbox"
                    aria-label={'Include ' + s.title}
                    checked={selection.picked.includes(s.id)}
                    disabled={
                      selection.busy ||
                      (selection.count >= briefLimit && !selection.picked.includes(s.id))
                    }
                    onChange={() => selection.toggle(s.id)}
                  />
                )}
                <div>
                  <strong>{s.title}</strong>
                  <small data-attention={attention(s)}>
                    {s.clientName} · {sessionState(s)} · {new Date(s.updated).toLocaleString()}
                  </small>
                </div>
                <button disabled={busy || selection.busy} onClick={() => open(s)}>
                  {attach ? 'Attach' : s.directory ? 'Open' : 'Details'}
                </button>
              </div>
            ))}
            {rows.length > slice.length && (
              <button
                className="session-more"
                onClick={() => setShown((previous) => new Map(previous).set(directory, count + 50))}
              >
                Show {Math.min(50, rows.length - slice.length)} More
              </button>
            )}
          </section>
        );
      })}
      {groups.size > limit && (
        <button className="session-more" onClick={() => setLimit((n) => n + pageSize)}>
          More Projects
        </button>
      )}
    </>
  );
}
