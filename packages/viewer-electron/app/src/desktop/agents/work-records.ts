import path from 'node:path';
import { z } from 'zod';
import { DocumentStore } from '@/desktop/persistence/document-store';
import {
  activeWork,
  blankMemory,
  defaultPolicy,
  memorySchema,
  planSchema,
  policySchema,
  workAnswerSchema,
  type ProjectMemory,
  type WorkRecord,
  type WorkPolicy,
} from '@/domain/agents/delegation';

export interface ProjectKey {
  directory: string;
  identity: string;
}
const project = z.strictObject({
  directory: z.string().max(32768),
  identity: z.string().max(160),
  policy: policySchema.optional(),
  memory: memorySchema,
});
const amount = z.number().finite().nonnegative();
const usage = z.strictObject({
  inputTokens: amount.optional(),
  outputTokens: amount.optional(),
  remainingPercent: amount.max(100).optional(),
  resetAt: amount.optional(),
  cents: amount.optional(),
});
const attempt = z.strictObject({
  assignment: z.string().max(64),
  providerKey: z
    .string()
    .regex(/^[0-9a-f]{64}$/u)
    .optional(),
  reused: z.boolean().optional(),
  role: z.enum(['review', 'work']),
  round: z.int().min(1).max(10),
  provider: z.string().max(240),
  name: z.string().max(512),
  started: amount,
  state: z.enum(['running', 'completed', 'failed', 'stopped']),
  ended: amount.optional(),
  answer: workAnswerSchema.optional(),
  usage: usage.optional(),
  detail: z.string().max(4000).optional(),
});
const retained = z.strictObject({
  id: z.uuid(),
  directory: z.string().max(32768),
  goal: z.string().max(12000),
  mode: policySchema.shape.mode,
  state: z.enum([
    'running',
    'watching',
    'completed',
    'question',
    'failed',
    'stopped',
    'interrupted',
    'limit',
  ]),
  started: amount,
  updated: amount,
  calls: z.int().min(0).max(60),
  round: z.int().min(0).max(10),
  detail: z.string().max(4000),
  finishing: z.boolean(),
  retained: z.literal(true),
  plan: planSchema,
  earlierEvidence: z
    .array(z.strictObject({ round: z.int().min(1).max(10), evidence: planSchema.shape.evidence }))
    .max(9)
    .optional(),
  projectIdentity: z.string().max(160).optional(),
  attempts: z.array(attempt).max(67),
  picture: z.boolean(),
});
const schema = z.strictObject({
  version: z.literal(1),
  revision: z.int().min(0),
  global: policySchema,
  projects: z.array(project).max(500),
  runs: z.array(retained).max(100),
});
type Library = z.infer<typeof schema>;

/** Preferences confer no permissions. Restored reports have no executable state. */
export class WorkRecords {
  private store: DocumentStore<Library>;
  private writes: Promise<void> = Promise.resolve();
  private load?: Promise<void>;
  private library: Library = {
    version: 1,
    revision: 0,
    global: defaultPolicy,
    projects: [],
    runs: [],
  };
  constructor(folder: string) {
    this.store = new DocumentStore(
      path.join(folder, 'agent-work-v1.json'),
      (value) => schema.parse(value),
      32 * 1024 * 1024,
    );
  }
  ready() {
    return (this.load ??= this.store.load().then((saved) => {
      if (!saved) return;
      for (const run of saved.runs)
        if (activeWork(run.state)) {
          run.state = 'interrupted';
          run.detail = 'Viewer closed during this run. Review before continuing.';
          for (const entry of run.attempts) if (entry.state === 'running') entry.state = 'stopped';
        }
      this.library = saved;
    }));
  }
  get runs(): readonly WorkRecord[] {
    return this.library.runs;
  }
  settings(key?: ProjectKey) {
    const { global, projects, revision } = this.library;
    const found =
      key && projects.find((p) => p.identity === key.identity && p.directory === key.directory);
    return structuredClone({
      revision,
      global,
      project: found?.policy,
      memory: found?.memory ?? blankMemory,
    });
  }
  private change(update: (copy: Library) => void) {
    const task = this.writes
      .catch(() => {})
      .then(async () => {
        await this.ready();
        const copy = structuredClone(this.library);
        update(copy);
        await this.store.save(copy);
        this.library = copy;
      });
    this.writes = task;
    return task;
  }
  set(
    revision: number,
    key: ProjectKey | undefined,
    patch: { policy: WorkPolicy | null } | { memory: ProjectMemory },
  ) {
    return this.change((copy) => {
      if (revision !== copy.revision)
        throw new Error(
          'Agent defaults or project notes changed in another window. Open them again.',
        );
      copy.revision++;
      if (!key && 'policy' in patch) {
        copy.global = patch.policy ?? defaultPolicy;
        return;
      }
      if (!key) throw new Error('Choose a project folder.');
      const current = copy.projects.find(
        (p) => p.identity === key.identity && p.directory === key.directory,
      );
      const item = current ?? { ...key, memory: blankMemory, policy: undefined };
      if ('memory' in patch) item.memory = patch.memory;
      else item.policy = patch.policy ?? undefined;
      if (!current) copy.projects.push(item);
    });
  }
  save(record: WorkRecord) {
    return this.change((copy) => {
      const row = retained.parse(record);
      const previous = copy.runs.findIndex((r) => r.id === row.id);
      if (previous < 0) {
        if (copy.runs.length >= 100)
          throw new Error('Viewer holds 100 saved runs. Run without saving this brief.');
        copy.runs.push(row);
      } else copy.runs[previous] = row;
    });
  }
  async close() {
    await this.writes;
    await this.store.flush();
  }
}
