import { tr, trMessage } from '@/domain/language/text';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { useEffect, useRef, useState } from 'react';
import { ProjectConversations } from './ProjectConversations';
import { namedProjects } from '@/domain/agents/named-projects';
import { suggestAssignments } from '@/domain/agents/assignment-suggestion';
import {
  defaultBrief,
  destinations,
  memoryEvidence,
  modeDescriptions,
  modeLabels,
  modes,
  planSchema,
  validatePlan,
  type Assignment,
  type WorkPlan,
  type WorkPolicy,
  type WorkRequest,
  type WorkRecord,
  type WorkStatus,
} from '@/domain/agents/delegation';
import type { ModelImage } from '@/domain/models/images';
import { PathLabel } from '@/renderer/ui/PathLabel';
import { CopyButton } from '@/renderer/ui/primitives';
import { DictationButton } from '@/renderer/speech/DictationButton';
import { report } from '@/renderer/state/store';
import { EvidenceEditor } from './EvidenceEditor';
import { ProjectNotes, WorkerSelect, WorkLimits } from './WorkControls';

export interface WorkDraft {
  directory: string;
  goal?: string;
  evidence?: WorkPlan['evidence'];
  picture?: ModelImage;
  plan?: WorkPlan;
  notice?: string;
  suggest?: boolean;
  recovery?: WorkRecord;
}
function Picture({ image }: { image: ModelImage }) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([new Uint8Array(image.data)], { type: image.type }));
    if (ref.current) ref.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [image]);
  return <img ref={ref} alt={tr('Picture to share')} />;
}

export function WorkEditor({
  status,
  draft,
  busy,
  submit,
  showRuns,
}: {
  status: WorkStatus;
  draft: WorkDraft;
  busy: boolean;
  submit(request: WorkRequest): void;
  showRuns(): void;
}) {
  const { directory } = draft;
  const [goal, setGoal] = useState(draft.plan?.goal ?? draft.goal ?? '');
  const [evidence, setEvidence] = useState(draft.plan?.evidence ?? draft.evidence ?? []);
  const [picture, setPicture] = useState(draft.picture);

  const [notes, setNotes] = useState(status.memory);
  const [retain, setRetain] = useState(false);
  const [reading, setReading] = useState(false);
  const projects = namedProjects(goal);
  const workers = status.providers.filter((p) => !p.unavailable && (!picture || p.images));
  const proposal = suggestAssignments(goal, workers);
  const preset = draft.suggest && !draft.plan ? proposal : undefined;
  const applyBatch = (settings: WorkPolicy) =>
    proposal?.batch && settings.mode !== 'observe'
      ? { ...settings, mode: 'batch' as const }
      : settings;
  const [policy, setPolicy] = useState(() => {
    const settings = draft.plan?.policy ?? status.project ?? status.global;
    return preset ? applyBatch(settings) : settings;
  });
  const [jobs, setJobs] = useState<Assignment[]>(
    draft.plan?.assignments ??
      preset?.jobs ?? [
        {
          id: 'step1',
          provider: workers[0]?.id ?? '',
          role: 'work',
          brief: defaultBrief,
          after: [],
        },
      ],
  );
  const counter = useRef(jobs.length);
  const focus = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    focus.current?.focus();
  }, []);
  const plan: WorkPlan = { directory, goal, policy, assignments: jobs, evidence };
  const ids = new Set(jobs.flatMap(destinations));
  const chosen = workers.filter((p) => ids.has(p.id));
  const unsupported = chosen.some(
    (p) => (policy.cents && !p.costLimit) || (policy.outputTokens && !p.outputLimit),
  );
  const missing = chosen.length !== ids.size;
  const validation = planSchema.safeParse(plan);
  const problem = missing
    ? tr('Choose an available provider.')
    : unsupported
      ? tr('These providers cannot enforce the selected limits.')
      : (validatePlan(plan) ??
        (!validation.success && goal.trim()
          ? tr(
              'Complete the assignments and evidence. Use up to 16 items and 64,000 characters in total.',
            )
          : ''));
  const add = (role: Assignment['role']) => {
    const review = role === 'review';
    const after = review ? jobs.filter((j) => j.role === 'work').map((j) => j.id) : [];
    let id: string;
    do {
      id = 'step' + ++counter.current;
    } while (jobs.some((j) => j.id === id));
    const provider =
      workers.find((p) => !jobs.some((j) => destinations(j).includes(p.id)))?.id ??
      (review ? '' : (workers[0]?.id ?? ''));
    setJobs([
      ...jobs,
      {
        id,
        role,
        provider,
        after,
        brief: review ? tr('Verify the results against the evidence. Report any discrepancy.') : '',
      },
    ]);
  };
  const save = (scope: 'global' | 'project' | 'inherit') => {
    submit({
      kind: 'defaults',
      directory: scope === 'global' ? undefined : directory,
      policy: scope === 'inherit' ? null : policy,
      revision: status.revision,
    });
    if (scope === 'inherit') setPolicy(status.global);
  };
  return (
    <>
      <div className="work-scroll">
        <fieldset disabled={busy}>
          <div className="work-directory">
            <PathLabel path={directory} />
          </div>
          {draft.notice && <p role="status">{trMessage(draft.notice)}</p>}
          <div className="work-heading">
            <label htmlFor="agent-goal">{tr('Goal')}</label>
            <DictationButton
              compact
              target={directory}
              destination={tr('Goal')}
              maxLength={12000 - goal.length}
              onUse={(value) => setGoal((text) => (text + ' ' + value).trim().slice(0, 12000))}
            />
          </div>
          <textarea
            id="agent-goal"
            data-autofocus
            ref={focus}
            rows={3}
            maxLength={12000}
            value={goal}
            placeholder={tr(
              'What should the agents deliver? You can name each agent and its assignment.',
            )}
            onChange={(event) => setGoal(event.currentTarget.value)}
          />
          {projects.length > 0 && (
            <ProjectConversations
              key={JSON.stringify(projects)}
              names={projects}
              evidence={evidence}
              reading={reading}
              setReading={setReading}
              include={(items) => setEvidence((current) => [...current, ...items])}
            />
          )}
          {proposal &&
            jobs.length === 1 &&
            jobs[0]?.brief === defaultBrief &&
            !evidence.some((e) => e.recipients) &&
            policy.mode !== 'observe' && (
              <div className="work-actions">
                <button
                  onClick={() => {
                    setJobs(proposal.jobs);
                    setPolicy(applyBatch(policy));
                    counter.current = proposal.jobs.length;
                  }}
                >
                  {tr('Use Named Agents')}
                </button>
                <span>{tr('Review suggested assignments before sending.')}</span>
              </div>
            )}
          <div className="work-mode">
            <label>
              {tr('Mode')}{' '}
              <ChoiceButton
                label={tr('Mode')}
                value={policy.mode}
                choices={modes.map((mode) => ({
                  value: mode,
                  label: modeLabels[mode],
                }))}
                onChoose={(value) => {
                  const mode = value as WorkPolicy['mode'];
                  setPolicy({ ...policy, mode });
                  if (mode === 'assist')
                    setJobs(jobs.map((job) => ({ ...job, fallback: undefined })));
                }}
              />
            </label>
            <p>{tr(modeDescriptions[policy.mode])}</p>
          </div>
          {policy.mode !== 'observe' && (
            <>
              {workers.length > 0 &&
                jobs.map((job, index) => (
                  <WorkerSelect
                    key={job.id}
                    {...{ job, index, jobs }}
                    providers={status.providers.filter((p) => !picture || p.images)}
                    change={(next) => setJobs(jobs.map((j) => (j === job ? next : j)))}
                    discard={() => {
                      setEvidence(
                        evidence.map((e) =>
                          e.recipients
                            ? { ...e, recipients: e.recipients.filter((id) => id !== job.id) }
                            : e,
                        ),
                      );
                      setJobs(
                        jobs
                          .filter((j) => j !== job)
                          .map((j, i) => ({
                            ...j,
                            role: i === 0 ? 'work' : j.role,
                            after: j.after.filter((id) => id !== job.id),
                          })),
                      );
                    }}
                    retry={policy.retries > 0 && policy.mode !== 'assist'}
                  />
                ))}
              {chosen.some((p) => p.kind !== 'model') && (
                <p>
                  {tr(
                    'Installed clients use their signed-in accounts. They receive the brief in a private working folder with no project or terminal access.',
                  )}
                </p>
              )}
              {!workers.length && (
                <p>
                  {picture
                    ? tr('Choose a provider with image access.')
                    : tr('Add a model or allow agents to send document text.')}
                </p>
              )}
              <div className="work-actions">
                {!!workers.length && policy.mode !== 'assist' && jobs.length < 8 && (
                  <>
                    <button onClick={() => add('work')}>{tr('Add Assignment')}</button>
                    <button onClick={() => add('review')} disabled={workers.length < 2}>
                      {tr('Add Reviewer')}
                    </button>
                  </>
                )}
                <button
                  onClick={() =>
                    void window.viewer.openSettings('settings.providers').catch(report)
                  }
                >
                  {tr('Model Settings…')}
                </button>
              </div>
            </>
          )}
          {picture && (
            <div className="work-picture">
              <Picture image={picture} />
              {jobs.length > 1 && <span>{tr('All assignments receive this picture.')}</span>}
              <button onClick={() => setPicture(undefined)}>{tr('Exclude Picture')}</button>
            </div>
          )}
          <EvidenceEditor evidence={evidence} jobs={jobs} setEvidence={setEvidence} />
          <ProjectNotes
            notes={notes}
            change={setNotes}
            save={() =>
              submit({ kind: 'remember', directory, revision: status.revision, memory: notes })
            }
            include={() => setEvidence([...evidence, ...memoryEvidence(notes)])}
          />
          <WorkLimits
            policy={policy}
            change={(next) => {
              setPolicy(next);
              if (!next.retries) setJobs(jobs.map((j) => ({ ...j, fallback: undefined })));
            }}
            providers={chosen}
            save={save}
            hasProject={!!status.project}
          />
          <label className="work-check">
            <input
              type="checkbox"
              checked={retain}
              onChange={(e) => setRetain(e.currentTarget.checked)}
            />
            {tr('Save brief and results locally')}
          </label>
          {problem && !!workers.length && <p className="work-warning">{trMessage(problem)}</p>}
        </fieldset>
      </div>
      <footer>
        <button disabled={busy} onClick={showRuns}>
          {tr('Runs')}
        </button>
        <CopyButton
          copy={{
            text: [
              goal,
              ...jobs.map((j) => j.brief),
              ...evidence.map((e) => e.name + '\n' + e.text),
            ].join('\n\n'),
          }}
          appearance="text"
          label={tr('Copy Brief')}
          disabled={!goal.trim() || busy}
        />
        <button
          disabled={reading || busy || !!problem || !validation.success}
          className="primary"
          onClick={() =>
            submit({
              kind: 'start',
              plan,
              picture: picture ? { ...picture, data: new Uint8Array(picture.data) } : undefined,
              retain,
            })
          }
        >
          {tr('Review Run…')}
        </button>
      </footer>
    </>
  );
}
