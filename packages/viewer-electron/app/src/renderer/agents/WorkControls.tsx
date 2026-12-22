import { tr, trMessage } from '@/domain/language/text';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import type {
  Assignment,
  ProjectMemory,
  WorkProvider,
  WorkPolicy,
} from '@/domain/agents/delegation';
import { defaultBrief } from '@/domain/agents/delegation';
import { NumberField } from '@/renderer/ui/NumberField';

export function WorkLimits({
  policy,
  change,
  providers,
  save,
  hasProject,
}: {
  policy: WorkPolicy;
  change(policy: WorkPolicy): void;
  providers: WorkProvider[];
  save(scope: 'project' | 'global' | 'inherit'): void;
  hasProject: boolean;
}) {
  const limit = (
    key: 'minutes' | 'concurrency' | 'calls' | 'retries' | 'rounds',
    label: string,
    max: number,
  ) => (
    <label>
      {label}
      <NumberField
        value={policy[key]}
        min={key === 'retries' ? 0 : 1}
        max={max}
        onCommit={(value) => change({ ...policy, [key]: value })}
      />
    </label>
  );
  const supports = (cap: 'outputLimit' | 'costLimit') =>
    !!providers.length && providers.every((p) => p[cap]);
  return (
    <details>
      <summary>
        {tr('Limits and Defaults')}{' '}
        <span>
          {tr('{calls} requests · {minutes} min', { calls: policy.calls, minutes: policy.minutes })}
        </span>
      </summary>
      <div className="work-limits">
        {limit('minutes', tr('Minutes'), 1440)}
        {limit('calls', tr('Total requests'), 60)}
        {policy.mode !== 'assist' && (
          <>
            {limit('concurrency', tr('At once'), 6)}
            {limit('retries', tr('Retries'), 3)}
          </>
        )}
        {(policy.mode === 'steward' || policy.mode === 'autonomous') &&
          limit('rounds', tr('Batches'), 10)}
        {(supports('outputLimit') || policy.outputTokens !== undefined) && (
          <label>
            {tr('Output tokens')}
            <NumberField
              empty
              min={256}
              max={720000}
              placeholder={tr('No limit')}
              value={policy.outputTokens}
              onCommit={(v) => change({ ...policy, outputTokens: v })}
            />
          </label>
        )}
        {(providers.some((p) => p.kind === 'codex') || policy.reservePercent !== undefined) && (
          <label>
            {tr('Codex reserve (%)')}
            <NumberField
              empty
              min={1}
              max={100}
              placeholder={tr('No reserve')}
              value={policy.reservePercent}
              onCommit={(v) => change({ ...policy, reservePercent: v })}
            />
          </label>
        )}
        {(supports('costLimit') || policy.cents !== undefined) && (
          <label>
            {tr('US cents')}
            <NumberField
              empty
              min={1}
              max={100000}
              placeholder={tr('No limit')}
              value={policy.cents}
              onCommit={(v) => change({ ...policy, cents: v })}
            />
          </label>
        )}
      </div>
      {policy.reservePercent !== undefined && (
        <p>
          {tr(
            'Viewer skips Codex when its remaining quota is at or below the reserve or unknown. Set retries to use a fallback.',
          )}
        </p>
      )}
      <p>
        {tr(
          'Limits apply to the whole run, including reviews and retries. Token and spending limits are split equally across requests.',
        )}
      </p>
      <div className="work-actions">
        <button onClick={() => save('project')}>{tr('Use for Project')}</button>
        <button onClick={() => save('global')}>{tr('Use as Default')}</button>
        {hasProject && <button onClick={() => save('inherit')}>{tr('Follow Default')}</button>}
      </div>
    </details>
  );
}
export function ProjectNotes({
  notes,
  change,
  save,
  include,
}: {
  notes: ProjectMemory;
  change(notes: ProjectMemory): void;
  save(): void;
  include(): void;
}) {
  const labels: Record<keyof ProjectMemory, string> = {
    goal: tr('Project goal'),
    constraints: tr('Constraints'),
    decisions: tr('Decisions'),
    questions: tr('Open questions'),
    dependencies: tr('Dependencies'),
  };
  return (
    <details>
      <summary>{tr('Project Notes')}</summary>
      <p>{tr('Save notes locally for this folder. Add a copy to the brief to share them.')}</p>
      {(Object.keys(labels) as (keyof ProjectMemory)[]).map((key) => (
        <label key={key}>
          {labels[key]}
          <textarea
            rows={2}
            maxLength={key === 'decisions' ? 8000 : 4000}
            value={notes[key]}
            onChange={(e) => change({ ...notes, [key]: e.currentTarget.value })}
          />
        </label>
      ))}
      <div className="work-actions">
        <button onClick={save}>{tr('Save Notes')}</button>
        <button disabled={!Object.values(notes).some((v) => v.trim())} onClick={include}>
          {tr('Add to Brief')}
        </button>
      </div>
    </details>
  );
}
export function providerChoices(providers: WorkProvider[], unused?: string) {
  return providers
    .filter((provider) => provider.id !== unused && !provider.unavailable)
    .map((provider) => ({
      value: provider.id,
      label: [provider.name, provider.model, provider.effort].filter(Boolean).join(' · '),
    }));
}
export function WorkerSelect({
  job,
  index,
  jobs,
  providers,
  change,
  discard,
  retry,
}: {
  job: Assignment;
  index: number;
  jobs: Assignment[];
  providers: WorkProvider[];
  change(v: Assignment): void;
  discard(): void;
  retry: boolean;
}) {
  const title = (job.role === 'review' ? tr('Reviewer ') : tr('Provider ')) + (index + 1);
  const selected = providers.find((p) => p.id === job.provider);
  return (
    <section className="work-assignment">
      <div className="work-actions">
        <label>
          {jobs.length === 1 ? tr('Provider') : title}
          <ChoiceButton
            label={title}
            value={job.provider}
            placeholder={tr('Choose provider')}
            choices={providerChoices(providers)}
            onChoose={(provider) => change({ ...job, provider, fallback: undefined })}
          />
        </label>
        {retry && (
          <label>
            {tr('Fallback')}
            <ChoiceButton
              label={tr('Fallback {value}', { value: index + 1 })}
              value={job.fallback ?? ''}
              choices={[
                { value: '', label: tr('Same provider') },
                ...providerChoices(providers, job.provider),
              ]}
              onChoose={(fallback) => change({ ...job, fallback: fallback || undefined })}
            />
          </label>
        )}
        {jobs.length > 1 && (
          <button aria-label={tr('Remove {title}', { title })} onClick={discard}>
            {tr('Remove')}
          </button>
        )}
      </div>
      {selected?.unavailable && <p>{trMessage(selected.unavailable)}</p>}
      {(jobs.length > 1 || job.brief !== defaultBrief) && (
        <label>
          {tr('Assignment')} {index + 1}
          <textarea
            rows={2}
            maxLength={4000}
            value={job.brief}
            onChange={(e) => change({ ...job, brief: e.currentTarget.value })}
          />
        </label>
      )}
      {index > 0 && (
        <div className="work-actions">
          <span>{tr('Use results from')}</span>
          {jobs.slice(0, index).map((prior, i) => (
            <label className="work-check" key={prior.id}>
              <input
                type="checkbox"
                checked={job.after.includes(prior.id)}
                onChange={(e) =>
                  change({
                    ...job,
                    after: e.currentTarget.checked
                      ? [...job.after, prior.id]
                      : job.after.filter((key) => key !== prior.id),
                  })
                }
              />
              {tr('Assignment')} {i + 1}
            </label>
          ))}
        </div>
      )}
    </section>
  );
}
