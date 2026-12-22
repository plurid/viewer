import { tr } from '@/domain/language/text';
import { z } from 'zod';
import { providerActivity, type ProviderActivity } from './work-activity';
import { evidenceNavigationSchema } from '@/domain/files/inspection';
import { modelImageLimits, modelImageTypes } from '@/domain/models/images';

const directory = z
  .string()
  .max(32768)
  .refine((v) => v.startsWith('/') && !v.includes('\0'));
const id = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/u);
const label = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((v) => !/[\u0000-\u001f]/u.test(v));
const provider = z.string().trim().min(1).max(240);
export const modes = ['observe', 'assist', 'batch', 'autonomous', 'steward'] as const;
export const modeLabels: Record<(typeof modes)[number], string> = {
  observe: tr('Observe'),
  assist: tr('Assist'),
  batch: tr('Batch'),
  autonomous: tr('Autonomous'),
  steward: tr('Steward'),
};
export const modeDescriptions: Record<(typeof modes)[number], string> = {
  observe: 'Read existing reports and history. Nothing is sent.',
  assist: 'Ask one provider for a suggested next step.',
  batch: 'Run these assignments once, then stop.',
  autonomous: 'Revise after independent review within the approved limits.',
  steward: 'Check updated evidence while this run is open, within the approved limits.',
};
export const policySchema = z.strictObject({
  mode: z.enum(modes),
  concurrency: z.int().min(1).max(6),
  minutes: z.int().min(1).max(1440),
  calls: z.int().min(1).max(60),
  retries: z.int().min(0).max(3),
  rounds: z.int().min(1).max(10),
  outputTokens: z.int().min(256).max(720000).optional(),
  reservePercent: z.int().min(1).max(100).optional(),
  cents: z.int().min(1).max(100000).optional(),
});
export type WorkPolicy = z.infer<typeof policySchema>;
export const defaultBrief = 'Complete the goal using the supplied evidence.';
export const defaultPolicy: WorkPolicy = {
  mode: 'batch',
  concurrency: 2,
  minutes: 10,
  calls: 8,
  retries: 0,
  rounds: 3,
};
const conversation = z.strictObject({
  id: z.uuid(),
  updated: z.number().finite(),
  sequence: z.int().min(0),
});
export type ConversationVersion = z.infer<typeof conversation>;

const evidence = z.strictObject({
  name: label,
  text: z.string().trim().min(1).max(32000),
  source: evidenceNavigationSchema.extend({ quote: z.literal('') }).optional(),
  session: conversation.optional(),
  recipients: z.array(id).min(1).max(8).optional(),
});
const evidenceList = z
  .array(evidence)
  .max(16)
  .refine((items) => items.reduce((sum, e) => sum + e.text.length, 0) <= 64000);
const assignment = z.strictObject({
  id,
  provider,
  fallback: provider.optional(),
  brief: z.string().trim().min(1).max(4000),
  role: z.enum(['work', 'review']),
  after: z.array(id).max(8),
});
export const planSchema = z.strictObject({
  directory,
  goal: z.string().trim().min(1).max(12000),
  assignments: z.array(assignment).min(1).max(8),
  policy: policySchema,
  evidence: evidenceList,
});
export type WorkPlan = z.infer<typeof planSchema>;
export type Assignment = z.infer<typeof assignment>;
export const workAnswerSchema = z.strictObject({
  outcome: z.enum(['complete', 'question', 'revise']),
  text: z.string().trim().min(1).max(24000),
  citations: z.array(z.int().min(1).max(16)).max(16),
});
export type WorkAnswer = z.infer<typeof workAnswerSchema>;
export const memorySchema = z.strictObject({
  goal: z.string().max(4000),
  constraints: z.string().max(4000),
  decisions: z.string().max(8000),
  questions: z.string().max(4000),
  dependencies: z.string().max(4000),
});
export type ProjectMemory = z.infer<typeof memorySchema>;
export const blankMemory: ProjectMemory = {
  goal: '',
  constraints: '',
  decisions: '',
  questions: '',
  dependencies: '',
};
export function memoryEvidence(memory: ProjectMemory) {
  return Object.entries(memory).flatMap(([key, value]) =>
    value.trim() ? [{ name: 'Project ' + key, text: value.trim() }] : [],
  );
}
const picture = z.strictObject({
  type: z.enum(modelImageTypes),
  data: z
    .instanceof(Uint8Array)
    .refine((bytes) => bytes.byteLength > 0 && bytes.byteLength <= modelImageLimits.bytes),
});
export const workRequestSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('status'), directory: directory.optional() }),
  z.strictObject({ kind: z.literal('read'), id: z.uuid() }),
  z.strictObject({
    kind: z.literal('defaults'),
    directory: directory.optional(),
    policy: policySchema.nullable(),
    revision: z.int().min(0),
  }),
  z.strictObject({
    kind: z.literal('remember'),
    directory,
    memory: memorySchema,
    revision: z.int().min(0),
  }),
  z.strictObject({
    kind: z.literal('start'),
    plan: planSchema,
    picture: picture.optional(),
    retain: z.boolean().optional(),
  }),
  z.strictObject({
    kind: z.literal('recover'),
    id: z.uuid(),
    updated: z.number().finite().nonnegative(),
    changes: z.array(z.strictObject({ assignment: id, provider })).max(8),
    retain: z.boolean().optional(),
  }),
  z.strictObject({ kind: z.enum(['stop', 'finish']), id: z.uuid() }),
  z.strictObject({
    kind: z.literal('update'),
    id: z.uuid(),
    evidence: evidenceList,
    picture: picture.optional(),
  }),
  z.strictObject({ kind: z.literal('finish-batches'), ids: z.array(z.uuid()).min(1).max(12) }),
  z.strictObject({ kind: z.literal('stop-all') }),
]);
export type WorkRequest = z.infer<typeof workRequestSchema>;

export interface WorkProvider {
  id: string;
  name: string;
  model: string;
  endpoint: string;
  kind: 'model' | 'codex' | 'claude' | 'agy' | 'acp';
  revision?: string;
  /** An unavailable connection can still be shown with its reason. */
  unavailable?: string;
  images: boolean;
  outputLimit: boolean;
  costLimit: boolean;
  effort?: string;
}
export interface WorkUsage {
  inputTokens?: number;
  outputTokens?: number;
  cents?: number;
  remainingPercent?: number;
  resetAt?: number;
}
export type WorkState =
  | 'running'
  | 'watching'
  | 'completed'
  | 'question'
  | 'failed'
  | 'stopped'
  | 'interrupted'
  | 'limit';
export function activeWork(state: WorkState) {
  return state === 'running' || state === 'watching';
}
export interface WorkAttempt {
  assignment: string;
  role: Assignment['role'];
  reused?: boolean;
  providerKey?: string;
  round: number;
  provider: string;
  name: string;
  started: number;
  state: 'running' | 'completed' | 'failed' | 'stopped';
  ended?: number;
  answer?: WorkAnswer;
  usage?: WorkUsage;
  detail?: string;
}
export interface WorkSummary {
  id: string;
  directory: string;
  goal: string;
  mode: WorkPolicy['mode'];
  state: WorkState;
  started: number;
  updated: number;
  calls: number;
  round: number;
  detail: string;
  finishing: boolean;
  retained?: boolean;
  observing?: boolean;
  activity?: ProviderActivity[];
}
export interface WorkRecord extends WorkSummary {
  projectIdentity?: string;
  plan: WorkPlan;
  attempts: WorkAttempt[];
  earlierEvidence?: { round: number; evidence: WorkPlan['evidence'] }[];
  picture: boolean;
}
export interface WorkStatus {
  kind: 'status';
  revision: number;
  providers: WorkProvider[];
  global: WorkPolicy;
  project?: WorkPolicy;
  memory: ProjectMemory;
  runs: WorkSummary[];
}
export type WorkReply =
  WorkStatus | { kind: 'run'; run: WorkRecord } | { kind: 'cancelled' } | { kind: 'stopped' };
export function workSummary({
  plan: _plan,
  projectIdentity: _identity,
  picture: _picture,
  attempts,
  earlierEvidence: _earlier,
  ...summary
}: WorkRecord): WorkSummary {
  return { ...summary, goal: summary.goal.slice(0, 200), activity: providerActivity(attempts) };
}

export function destinations(job: Assignment) {
  return job.fallback ? [job.provider, job.fallback] : [job.provider];
}
export function assignedEvidence(plan: WorkPlan, job: Assignment) {
  return plan.evidence.flatMap((entry, index) =>
    !entry.recipients || entry.recipients.includes(job.id) ? [index + 1] : [],
  );
}

export function evidenceProblem(
  jobs: Assignment[],
  items: WorkPlan['evidence'],
  mode: WorkPolicy['mode'],
) {
  for (const [index, entry] of items.entries()) {
    const allowed = entry.recipients;
    if (!allowed) continue;
    const name = 'Evidence ' + (index + 1);
    if (
      !allowed.length ||
      new Set(allowed).size !== allowed.length ||
      allowed.some((id) => !jobs.some((j) => j.id === id))
    )
      return name + ' needs a valid assignment. Select recipients or exclude this item.';
    // A dependent receives the earlier answer. Autonomous reviews can also send back corrections.
    for (const job of jobs) {
      if (!allowed.includes(job.id) && job.after.some((id) => allowed.includes(id)))
        return (
          name +
          ' may appear in results. Include assignment ' +
          (jobs.indexOf(job) + 1) +
          ' or disconnect its dependency.'
        );
      if (
        mode === 'autonomous' &&
        job.role === 'review' &&
        allowed.includes(job.id) &&
        job.after.some((id) => !allowed.includes(id))
      )
        return name + ' may appear in feedback. Include the assignments this reviewer checks.';
    }
  }
}
export function validatePlan({
  assignments: jobs,
  policy,
  evidence,
}: WorkPlan): string | undefined {
  if (policy.mode === 'observe')
    return 'Observe only reads history. Choose a mode to send a request.';
  if (
    policy.mode === 'assist' &&
    (jobs.length !== 1 || jobs[0]?.role !== 'work' || jobs[0].fallback)
  )
    return 'Assist asks one provider for advice.';
  if (policy.calls < jobs.length) return 'Allow at least one request per assignment.';
  if (policy.outputTokens && policy.outputTokens < 256 * policy.calls)
    return 'Allow at least 256 output tokens per request.';
  if (policy.cents && policy.cents < policy.calls) return 'Allow at least one cent per request.';
  const items = new Map(jobs.map((j) => [j.id, j]));
  if (items.size !== jobs.length) return 'Use a unique ID for each assignment.';
  const seen = new Set<string>();
  const visit = (item: Assignment, parents: Set<string>): string | undefined => {
    if (parents.has(item.id)) return 'The assignments contain a cycle.';
    if (seen.has(item.id)) return;
    const pending = new Set([...parents, item.id]);
    for (const dependency of item.after) {
      const previous = items.get(dependency);
      if (!previous) return 'An assignment depends on an unknown result.';
      const problem = visit(previous, pending);
      if (problem) return problem;
    }
    seen.add(item.id);
  };
  for (const item of jobs) {
    const problem = visit(item, new Set());
    if (problem) return problem;
    if (item.provider === item.fallback) return 'Choose a different fallback provider.';
    if (new Set(item.after).size !== item.after.length)
      return 'An assignment repeats a dependency.';
    if (item.role === 'review') {
      if (!item.after.length) return 'Choose the work to review.';
      if (
        item.after.some((key) =>
          destinations(items.get(key)!).some((id) => destinations(item).includes(id)),
        )
      )
        return 'Use a different provider for the independent review.';
    }
  }
  if (policy.mode === 'autonomous' && !jobs.some((j) => j.role === 'review'))
    return 'Add an independent review for autonomous work.';
  return evidenceProblem(jobs, evidence, policy.mode);
}
