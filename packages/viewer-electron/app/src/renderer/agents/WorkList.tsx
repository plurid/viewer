import { currentLanguage, tr } from '@/domain/language/text';
import { useState } from 'react';
import {
  activeWork,
  type WorkRequest,
  type WorkState,
  type WorkSummary,
} from '@/domain/agents/delegation';
import { usageForRuns, type ProviderActivity } from '@/domain/agents/work-activity';
import { plural } from '@/domain/plural';
import { Empty } from '@/renderer/ui/primitives';
import { PathLabel } from '@/renderer/ui/PathLabel';

export const states: Record<WorkState, string> = {
  running: tr('Running'),
  watching: tr('Waiting for evidence'),
  completed: tr('Complete'),
  question: tr('Needs attention'),
  failed: tr('Failed'),
  stopped: tr('Stopped'),
  interrupted: tr('Interrupted'),
  limit: tr('Limit reached'),
};
const order = (run: WorkSummary) =>
  activeWork(run.state)
    ? 0
    : ['question', 'failed', 'interrupted', 'limit'].includes(run.state)
      ? 1
      : 2;

function Usage({ reports }: { reports: ProviderActivity[] }) {
  return (
    <details>
      <summary>{tr('Provider Usage')}</summary>
      <p>
        {tr(
          'Reported totals for the runs shown. Quotas reflect the last report and can change outside Viewer.',
        )}
      </p>
      {reports.map((report) => {
        const {
          name,
          calls,
          active,
          missing,
          costs,
          inputTokens,
          outputTokens,
          cents,
          measuredAt,
          remainingPercent,
          resetAt,
        } = report;
        const tokens = [
          inputTokens === undefined
            ? ''
            : tr('{tokens} in', { tokens: inputTokens.toLocaleString(currentLanguage()) }),
          outputTokens === undefined
            ? ''
            : tr('{tokens} out', { tokens: outputTokens.toLocaleString(currentLanguage()) }),
          missing ? plural(missing, 'incomplete token report') : '',
        ];
        return (
          <section className="work-usage" key={report.key}>
            <strong>{name}</strong> · {plural(calls, 'request')}
            {active > 0 && tr(' · {active} active', { active })}
            <p>{tokens.filter(Boolean).join(' · ')}</p>
            <p>
              {cents === undefined
                ? tr('Cost unknown')
                : tr('US${value} reported for {costs} of {count}', {
                    value: (cents / 100).toFixed(2),
                    costs,
                    count: plural(calls, 'request'),
                  })}
            </p>
            {remainingPercent !== undefined && measuredAt !== undefined && (
              <p>
                {tr('{remainingPercent}% remaining as of {value}', {
                  remainingPercent,
                  value: new Date(measuredAt).toLocaleString(),
                })}
                {resetAt !== undefined &&
                  tr(' · Reported reset {value}', { value: new Date(resetAt).toLocaleString() })}
              </p>
            )}
          </section>
        );
      })}
    </details>
  );
}

export function WorkList({
  runs,
  open,
  submit,
  busy,
}: {
  runs: WorkSummary[];
  open(id: string): void;
  submit(request: WorkRequest): void;
  busy: boolean;
}) {
  const [query, setQuery] = useState('');
  if (!runs.length)
    return (
      <Empty
        title={tr('No agent runs')}
        detail={tr(
          'Start a reviewed assignment or open Agent Sessions to see existing conversations.',
        )}
      />
    );
  const words = query.toLowerCase().trim().split(/\s+/u);
  const visible = runs
    .filter((run) => {
      const text = [
        run.goal,
        run.directory,
        states[run.state],
        run.mode,
        ...(run.activity?.map((row) => row.name) ?? []),
      ]
        .join(' ')
        .toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort((a, b) => order(a) - order(b) || b.updated - a.updated);
  const finish = visible.filter(
    (run) =>
      activeWork(run.state) && !run.finishing && ['steward', 'autonomous'].includes(run.mode),
  );
  const usage = usageForRuns(visible);
  return (
    <div className="work-list">
      {(runs.length > 1 || query || finish.length > 0) && (
        <div className="work-run-tools">
          {(runs.length > 1 || query) && (
            <input
              type="search"
              aria-label={tr('Filter runs')}
              placeholder={tr('Find a goal, project, provider or status')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          )}
          {finish.length > 0 && (
            <button
              disabled={busy}
              onClick={() => submit({ kind: 'finish-batches', ids: finish.map((run) => run.id) })}
            >
              {finish.length === 1
                ? tr('Finish Batch')
                : tr('Finish {count} Batches', { count: finish.length })}
            </button>
          )}
        </div>
      )}
      {!!usage.length && <Usage reports={usage} />}
      {!visible.length && <p>{tr('No runs match this filter.')}</p>}
      {visible.map((run) => (
        <section className="work-row" key={run.id}>
          <div>
            <strong>{run.goal}</strong>
            <PathLabel path={run.directory} />
            <small>
              {run.finishing && activeWork(run.state) ? tr('Finishing batch') : states[run.state]} ·{' '}
              {plural(run.calls, 'request')} · {new Date(run.updated).toLocaleString()}
            </small>
            {!!run.activity?.length && (
              <small>{run.activity.map((item) => item.name).join(' · ')}</small>
            )}
          </div>
          <button onClick={() => open(run.id)}>{tr('Open')}</button>
        </section>
      ))}
    </div>
  );
}
