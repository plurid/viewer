import { realpath } from 'node:fs/promises';
import { itemIdentity } from '../../domain/files/item-identity';
import { lstat } from '../files/stats';
import { absolute, entryForScan } from '../files/filesystem';
import { sameSourceVersion, sourceVersion } from '../../domain/files/inspection';
import {
  activeWork,
  validatePlan,
  workRequestSchema,
  workSummary,
  type ConversationVersion,
  type WorkPlan,
  type WorkReply,
  type WorkRequest,
  type WorkStatus,
  type WorkSummary,
} from '../../domain/agents/delegation';
import { recoveryPlan } from '../../domain/agents/recovery';
import { consent } from './work-consent';
import { workSession, workSessionSummary } from './work-session';
import {
  observationEvidence,
  watchSchema,
  type WatchOptions,
} from '../../domain/agents/observation';
import type { Sharing } from './observation';
import { AgentRun } from './agent-run';
import { WorkRecords, type ProjectKey } from './work-records';
import { chooseAdapters, type WorkAdapter, WorkProblem } from './work-adapter';

interface Ports {
  person(owner: number): boolean;
  currentSession?(owner: number, version: ConversationVersion): Promise<boolean>;
  access(paths: string[]): Promise<unknown>;
  adapters(): Promise<WorkAdapter[]>;
  confirm(owner: number, detail: string): Promise<boolean>;
  changed(id: string): void;
  /** Every change of a run, for telling the person when it ends or needs them. */
  progress?(run: WorkSummary): void;
  failure?(): void;
}
interface Managed {
  owner: number;
  key: ProjectKey;
  run: AgentRun;
  concurrency: number;
  providers: string;
}
function providerSignature(adapters: WorkAdapter[]) {
  return JSON.stringify(adapters.map((a) => a.provider).sort((a, b) => a.id.localeCompare(b.id)));
}

export class AgentCoordinator {
  private readonly storage: WorkRecords;
  private readonly runs = new Map<string, Managed>();
  private readonly pending = new Map<number, AbortController>();
  private closed = false;
  constructor(
    data: string,
    private readonly ports: Ports,
  ) {
    this.storage = new WorkRecords(data);
  }
  private async project(directory: string): Promise<ProjectKey> {
    await this.ports.access([directory]);
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink())
      throw new Error('Choose an ordinary project folder.');
    const actual = await realpath(directory);
    const canonical = await lstat(actual);
    if (!canonical.isDirectory() || itemIdentity(info) !== itemIdentity(canonical))
      throw new Error('The project folder changed.');
    return { directory: actual, identity: itemIdentity(info) + ':' + info.birthtimeMs };
  }
  private async check(key: ProjectKey) {
    if ((await this.project(key.directory)).identity !== key.identity)
      throw new WorkProblem('The project folder changed. Review a new run.');
  }
  get activeCount() {
    return [...this.runs.values()].filter((item) => activeWork(item.run.summary().state)).length;
  }
  private summaries() {
    const index = new Map(this.storage.runs.map((r) => [r.id, workSummary(r)]));
    for (const [id, item] of this.runs) index.set(id, item.run.summary());
    return [...index.values()].sort((a, b) => b.updated - a.updated);
  }
  async sessions(owner: number) {
    this.guard(owner);
    await this.storage.ready();
    this.guard(owner);
    return this.summaries().map(workSessionSummary);
  }
  async session(owner: number, id: string) {
    this.guard(owner);
    await this.storage.ready();
    this.guard(owner);
    const record = this.runs.get(id)?.run.read() ?? this.storage.runs.find((r) => r.id === id);
    if (record) return workSession(record);
  }
  private async status(key?: ProjectKey): Promise<WorkStatus> {
    const providers = (await this.ports.adapters()).map((a) => a.provider);
    return { kind: 'status', providers, ...this.storage.settings(key), runs: this.summaries() };
  }
  private notify(run: AgentRun) {
    const summary = run.summary();
    if (summary.retained) void this.storage.save(run.read()).catch(() => this.ports.failure?.());
    this.ports.changed(summary.id);
    this.ports.progress?.(summary);
  }
  private guard(owner: number) {
    if (this.closed || !this.ports.person(owner))
      throw new Error('Only the person can supervise assignments in Viewer.');
  }
  async request(raw: WorkRequest, owner: number): Promise<WorkReply> {
    this.guard(owner);
    const request = workRequestSchema.parse(raw);
    if (request.kind === 'finish-batches') {
      for (const id of new Set(request.ids)) this.runs.get(id)?.run.finish();
      return { kind: 'stopped' };
    }
    if (request.kind === 'stop-all') {
      this.stopAll();
      return { kind: 'stopped' };
    }
    if (request.kind === 'stop' || request.kind === 'finish') {
      const item = this.runs.get(request.id);
      if (!item) throw new Error('This run has already ended.');
      if (request.kind === 'finish') item.run.finish();
      else item.run.stop();
      return { kind: 'run', run: item.run.read() };
    }
    if (request.kind === 'start' || request.kind === 'update' || request.kind === 'recover')
      return this.review(request, owner);
    await this.storage.ready();
    this.guard(owner);
    if (request.kind === 'read') {
      const record =
        this.runs.get(request.id)?.run.read() ?? this.storage.runs.find((r) => r.id === request.id);
      if (!record) throw new Error('This run is no longer available.');
      return { kind: 'run', run: structuredClone(record) };
    }
    const key =
      'directory' in request && request.directory
        ? await this.project(request.directory)
        : undefined;
    this.guard(owner);
    if (request.kind === 'defaults' || request.kind === 'remember') {
      await this.storage.set(
        request.revision,
        key,
        request.kind === 'remember' ? { memory: request.memory } : { policy: request.policy },
      );
      this.ports.changed('preferences');
    }
    return this.status(key);
  }
  /** Only the desktop observation service receives this capability. No IPC call accepts a frame for it. */
  async prepareWatch(
    owner: number,
    raw: WatchOptions,
    description: string,
    signal: AbortSignal,
  ): Promise<Sharing | undefined> {
    this.guard(owner);
    const options = watchSchema.parse(raw);
    const { target } = options;
    if (!target || options.sharing !== 'automatic') throw new Error('Review the watch settings.');
    const { directory, provider, goal, picture } = target;
    const plan: WorkPlan = {
      directory,
      goal,
      policy: {
        mode: 'steward',
        minutes: options.minutes,
        concurrency: 1,
        calls: options.limit,
        rounds: options.limit,
        retries: 0,
      },
      evidence: [],
      assignments: [
        {
          id: 'inspect',
          role: 'work',
          provider,
          after: [],
          brief: 'Inspect the new observation against the goal. State the supporting details.',
        },
      ],
    };
    const reply = await this.review({ kind: 'start', plan }, owner, {
      description,
      picture,
      signal,
    });
    if (reply.kind !== 'run') return;
    const item = this.runs.get(reply.run.id);
    if (!item) throw new Error('Review this watch again.');
    const { run } = item;
    if (signal.aborted) {
      run.stop();
      return;
    }
    return {
      id: run.id,
      signal: run.signal,
      stop: () => run.stop(),
      send: async (frame) => {
        this.guard(owner);
        if (
          signal.aborted ||
          frame.source !== 'window' ||
          frame.id !== options.id ||
          JSON.stringify(frame.area) !== JSON.stringify(options.area)
        )
          throw new Error('This observation is no longer approved.');
        const permitted = {
          ...frame,
          text: options.ocr ? frame.text : '',
          controls: options.accessibility ? frame.controls : '',
        };
        if (!picture && !permitted.text.trim() && !permitted.controls.trim())
          throw new Error('No approved text was available.');
        await run.update(observationEvidence(permitted), picture ? frame.picture : undefined);
        return { id: run.id, done: !activeWork(run.summary().state) };
      },
    };
  }
  private async checkEvidence(owner: number, evidence: WorkPlan['evidence']) {
    for (const { session, source } of evidence) {
      this.guard(owner);
      if (source) {
        try {
          const path = absolute(source.path);
          await this.ports.access([path]);
          const file = await entryForScan(path);
          if (
            file.linkTarget ||
            file.kind !== 'file' ||
            !sameSourceVersion(sourceVersion(file), source.version)
          )
            throw new Error();
        } catch {
          throw new WorkProblem(
            'A linked file changed or is unavailable. Review a fresh selection.',
          );
        }
      }
      if (!session) continue;
      if (!(await this.ports.currentSession?.(owner, session)))
        throw new WorkProblem(
          'A conversation changed or disconnected. Review the current excerpts again.',
        );
    }
  }

  private recover(request: Extract<WorkRequest, { kind: 'recover' }>) {
    const record =
      this.runs.get(request.id)?.run.read() ??
      this.storage.runs.find((run) => run.id === request.id);
    if (!record || record.updated !== request.updated)
      throw new Error('The previous run changed or is no longer available.');
    const { plan, reused } = recoveryPlan(record, request.changes);
    return { plan, reused, projectIdentity: record.projectIdentity };
  }

  private async review(
    input: Extract<WorkRequest, { kind: 'start' | 'update' | 'recover' }>,
    owner: number,
    watch?: { description: string; picture: boolean; signal: AbortSignal },
  ): Promise<WorkReply> {
    if (this.pending.has(owner)) throw new Error('Finish the open review first.');
    const controller = new AbortController();
    this.pending.set(owner, controller);
    const approved = () =>
      !watch?.signal.aborted &&
      !this.closed &&
      !controller.signal.aborted &&
      this.ports.person(owner);
    try {
      await this.storage.ready();
      if (!approved()) return { kind: 'cancelled' };
      const recovery = input.kind === 'recover' ? this.recover(input) : undefined;
      const reused = recovery?.reused ?? [];
      const request: Extract<WorkRequest, { kind: 'start' | 'update' }> =
        input.kind === 'recover'
          ? { kind: 'start', plan: recovery!.plan, retain: input.retain }
          : input;
      const previous = request.kind === 'update' ? this.runs.get(request.id) : undefined;
      const record = previous?.run.read();
      if (
        request.kind === 'update' &&
        (!record ||
          record.observing ||
          record.state !== 'watching' ||
          record.picture !== !!request.picture ||
          previous?.owner !== owner)
      )
        throw new Error('The original run is no longer waiting for evidence.');
      const plan =
        request.kind === 'start' ? request.plan : { ...record!.plan, evidence: request.evidence };
      const retain = !!(request.kind === 'start' ? request.retain : record?.retained);
      const problem = validatePlan(plan);
      if (problem) throw new Error(problem);
      const key = await this.project(plan.directory);
      if (
        (previous && previous.key.identity !== key.identity) ||
        (recovery && recovery.projectIdentity !== key.identity)
      )
        throw new Error('The project folder changed.');
      plan.directory = key.directory;
      const picture = watch?.picture ?? !!request.picture;
      await this.checkEvidence(owner, plan.evidence);
      const chosen = chooseAdapters(plan, await this.ports.adapters(), picture, reused);
      const providers = providerSignature(chosen);
      if (previous && providers !== previous.providers)
        throw new WorkProblem('A provider changed. Review a new run.');
      if (
        !approved() ||
        !(await this.ports.confirm(
          owner,
          (watch ? watch.description + '\n\n' : '') +
            consent(plan, chosen, picture, retain, reused),
        )) ||
        !approved()
      )
        return { kind: 'cancelled' };
      await this.check(key);
      await this.checkEvidence(owner, plan.evidence);
      const current = chooseAdapters(plan, await this.ports.adapters(), picture, reused);
      if (providers !== providerSignature(current))
        throw new Error('A provider changed. Review the run again.');
      if (!approved()) return { kind: 'cancelled' };
      if (previous) {
        void previous.run.update(plan.evidence, request.picture);
        return { kind: 'run', run: previous.run.read() };
      }
      const active = [...this.runs.values()].filter((r) => activeWork(r.run.summary().state));
      if (active.reduce((sum, r) => sum + r.concurrency, 0) + plan.policy.concurrency > 12)
        throw new Error('Wait for a running batch to finish or reduce parallel requests.');
      const run = new AgentRun(plan, chosen, (instance) => this.notify(instance), {
        picture: request.picture,
        retained: retain,
        projectIdentity: key.identity,
        reused,
        verify: async (worker, shared, signal) => {
          await this.check(key);
          signal.throwIfAborted();
          await this.checkEvidence(owner, shared);
          const fresh = (await this.ports.adapters()).filter(
            (a) => a.provider.id === worker.provider.id,
          );
          if (fresh.length !== 1 || providerSignature(fresh) !== providerSignature([worker]))
            throw new WorkProblem('A provider changed. Review a new run.');
          signal.throwIfAborted();
          this.guard(owner);
        },
      });
      this.runs.set(run.id, { owner, run, key, providers, concurrency: plan.policy.concurrency });
      if (retain) {
        try {
          await this.storage.save(run.read());
        } catch (error) {
          this.runs.delete(run.id);
          throw error;
        }
      }
      if (!approved()) {
        run.stop();
        return { kind: 'cancelled' };
      }
      void run.start(watch);
      this.trim();
      return { kind: 'run', run: run.read() };
    } finally {
      if (this.pending.get(owner) === controller) this.pending.delete(owner);
    }
  }
  private trim() {
    if (this.runs.size <= 32) return;
    for (const [id, item] of this.runs) {
      if (!activeWork(item.run.summary().state)) this.runs.delete(id);
      if (this.runs.size <= 32) break;
    }
  }
  ownerClosed(owner: number) {
    this.pending.get(owner)?.abort();
    for (const item of this.runs.values()) if (item.owner === owner) item.run.stop(true);
  }
  stopAll() {
    for (const token of this.pending.values()) token.abort();
    for (const item of this.runs.values()) item.run.stop(this.closed);
  }
  async close() {
    this.closed = true;
    this.stopAll();
    await this.storage.close();
  }
}
