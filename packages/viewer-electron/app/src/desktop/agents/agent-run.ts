import { randomUUID } from 'node:crypto';
import {
  activeWork,
  validatePlan,
  workSummary,
  assignedEvidence,
  workAnswerSchema,
  type Assignment,
  type WorkAnswer,
  type WorkPlan,
  type WorkRecord,
  type WorkState,
  type WorkSummary,
  type WorkAttempt,
} from '../../domain/agents/delegation';
import type { ModelImage } from '../../domain/models/images';
import { waitForProvider } from '../models/provider-response';
import {
  chooseAdapters,
  providerKey,
  RetryableRequest,
  WorkProblem,
  type WorkAdapter,
  type WorkTurn,
} from './work-adapter';

interface RunOptions {
  picture?: ModelImage;
  retained?: boolean;
  projectIdentity?: string;
  reused?: WorkAttempt[];
  verify?(worker: WorkAdapter, shared: WorkPlan['evidence'], signal: AbortSignal): Promise<void>;
}

/** One approval covers a fixed graph and bounded inputs. A provider can return an answer only. */
export class AgentRun {
  readonly id = randomUUID();
  private readonly record: WorkRecord;
  private readonly abort = new AbortController();
  private readonly adapters: Map<string, WorkAdapter>;
  private readonly deadline: number;
  private timer?: ReturnType<typeof setTimeout>;
  private started = false;
  private picture?: ModelImage;
  private readonly verify?: RunOptions['verify'];
  constructor(
    plan: WorkPlan,
    adapters: WorkAdapter[],
    private readonly changed: (run: AgentRun) => void,
    options: RunOptions = {},
  ) {
    const { picture, retained = false, projectIdentity, reused = [] } = options;
    this.verify = options.verify;
    const problem = validatePlan(plan);
    if (problem) throw new Error(problem);
    this.adapters = new Map(
      chooseAdapters(plan, adapters, !!picture, reused).map((item) => [item.provider.id, item]),
    );
    const now = Date.now();
    this.deadline = now + plan.policy.minutes * 60000;
    this.picture = picture;
    this.record = {
      id: this.id,
      plan: structuredClone(plan),
      picture: !!picture,
      projectIdentity,
      retained,
      directory: plan.directory,
      goal: plan.goal,
      mode: plan.policy.mode,
      state: 'running',
      started: now,
      updated: now,
      calls: 0,
      round: 0,
      finishing: false,
      detail: 'Preparing assignments…',
      attempts: structuredClone(reused),
    };
  }
  private notify() {
    this.record.updated = Date.now();
    this.changed(this);
  }
  read() {
    return structuredClone(this.record);
  }
  summary(): WorkSummary {
    return workSummary(this.record);
  }
  private end(state: WorkState, detail: string) {
    if (!activeWork(this.record.state)) return;
    clearTimeout(this.timer);
    this.record.state = state;
    this.record.detail = detail;
    this.picture = undefined;
    for (const item of this.record.attempts)
      if (item.state === 'running') {
        item.state = 'stopped';
        item.ended = Date.now();
      }
    this.abort.abort();
    this.notify();
  }
  stop(interrupted = false) {
    this.end(
      interrupted ? 'interrupted' : 'stopped',
      interrupted ? 'Viewer closed during this run.' : 'Stopped by you.',
    );
  }
  finish() {
    if (this.record.state === 'watching') {
      this.end('completed', 'Stopped after the last batch.');
      return;
    }
    if (this.record.state === 'running') {
      this.record.finishing = true;
      this.notify();
    }
  }
  get signal() {
    return this.abort.signal;
  }
  async start(watch?: { picture: boolean }) {
    if (this.started || this.abort.signal.aborted) return;
    this.started = true;
    this.timer = setTimeout(
      () => this.end('limit', 'Time limit reached.'),
      Math.max(1, this.deadline - Date.now()),
    );
    this.timer.unref?.();
    if (watch) {
      this.record.state = 'watching';
      this.record.picture = watch.picture;
      this.record.observing = true;
      this.record.detail = 'Waiting for the selected window region.';
      this.notify();
      return;
    }
    await this.perform();
  }
  update(evidence: WorkPlan['evidence'], picture?: ModelImage) {
    if (this.record.state !== 'watching' || this.record.picture !== !!picture)
      throw new Error('Review a new run for this evidence.');
    if (this.record.round > 0)
      (this.record.earlierEvidence ??= []).push({
        round: this.record.round,
        evidence: this.record.plan.evidence,
      });
    this.record.plan.evidence = structuredClone(evidence);
    this.picture = picture;
    this.record.state = 'running';
    return this.perform();
  }
  private async perform() {
    try {
      let feedback = new Map<string, WorkAnswer[]>();
      const { plan } = this.record;
      const answers = new Map<string, WorkAnswer>();
      for (const item of this.record.attempts) {
        if (item.reused && item.answer) answers.set(item.assignment, item.answer);
      }
      while (!this.abort.signal.aborted) {
        this.record.round++;
        await this.batch(answers, feedback);
        this.abort.signal.throwIfAborted();
        if (Array.from(answers.values()).some((a) => a.outcome === 'question')) {
          this.end('question', 'A decision or more evidence is needed.');
          return;
        }
        feedback = new Map();
        for (const job of plan.assignments) {
          const answer = answers.get(job.id);
          if (answer?.outcome !== 'revise') continue;
          for (const id of job.role === 'review' ? job.after : [job.id]) {
            const prior = answers.get(id);
            feedback.set(id, [
              ...(feedback.get(id) ?? (prior && prior !== answer ? [prior] : [])),
              answer,
            ]);
          }
        }
        if (feedback.size) {
          if (
            !this.record.finishing &&
            plan.policy.mode === 'autonomous' &&
            this.record.round < plan.policy.rounds
          ) {
            for (const id of feedback.keys()) answers.delete(id);
            // Keep independent results, invalidating each result downstream of a correction.
            for (let pass = 0; pass < plan.assignments.length; pass++)
              for (const job of plan.assignments)
                if (job.after.some((id) => !answers.has(id))) answers.delete(job.id);
            continue;
          }
          this.end('question', 'Review the requested corrections.');
          return;
        }
        if (
          !this.record.finishing &&
          plan.policy.mode === 'steward' &&
          this.record.round < plan.policy.rounds &&
          this.record.calls < plan.policy.calls
        ) {
          this.picture = undefined;
          this.record.state = 'watching';
          this.record.detail = 'Waiting for updated evidence.';
          this.notify();
          return;
        }
        this.end(
          'completed',
          this.record.finishing ? 'Stopped after this batch.' : 'Results ready for review.',
        );
        return;
      }
    } catch (error) {
      this.fail(error);
    }
  }

  private fail(error: unknown) {
    this.end(
      'failed',
      error instanceof WorkProblem
        ? error.message
        : 'The assignment failed. Check the connection and permissions.',
    );
  }

  private needsDecision() {
    return this.record.attempts.some(
      (attempt) => attempt.round === this.record.round && attempt.answer?.outcome === 'question',
    );
  }

  /** Refill one slot at a time. A question or a request limit drains the turns already underway. */
  private async batch(answers: Map<string, WorkAnswer>, feedback: Map<string, WorkAnswer[]>) {
    const { plan } = this.record;
    const pending = new Set(plan.assignments.filter((job) => !answers.has(job.id)));
    const running = new Set<Promise<void>>();
    let limited = false;
    const execute = async (job: Assignment) => {
      const deps = job.after.map((id) => ({ id, answer: answers.get(id)! }));
      const answer = await this.request(job, deps, feedback.get(job.id));
      this.abort.signal.throwIfAborted();
      if (answer) answers.set(job.id, answer);
      else if (!this.needsDecision()) limited = true;
    };
    do {
      this.abort.signal.throwIfAborted();
      for (const job of pending) {
        if (limited || this.needsDecision() || running.size >= plan.policy.concurrency) break;
        if (!job.after.every((id) => answers.get(id)?.outcome === 'complete')) continue;
        pending.delete(job);
        const task = execute(job)
          .catch((error) => this.fail(error))
          .finally(() => running.delete(task));
        running.add(task);
      }
      if (running.size) await Promise.race(running);
      else break;
    } while (pending.size || running.size);
    if (limited && !this.needsDecision()) this.end('limit', 'Request limit reached.');
  }

  private async request(
    job: Assignment,
    dependencies: WorkTurn['dependencies'],
    feedback?: WorkAnswer[],
  ) {
    const { plan } = this.record;
    const { policy } = plan;
    const signal = this.abort.signal;
    for (let retry = 0; ; retry++) {
      signal.throwIfAborted();
      const timeout = this.deadline - Date.now();
      if (timeout <= 0) {
        this.end('limit', 'Time limit reached.');
        signal.throwIfAborted();
      }
      if (this.record.calls >= policy.calls || this.needsDecision()) return;
      const providerID = retry > 0 && job.fallback ? job.fallback : job.provider;
      const adapter = this.adapters.get(providerID)!;
      const numbers = assignedEvidence(plan, job);
      const turn: WorkTurn = {
        providerID,
        goal: plan.goal,
        assignment: job,
        advice: policy.mode === 'assist',
        evidence: numbers.map((n) => {
          const { name, text } = plan.evidence[n - 1]!;
          return { name, text };
        }),
        evidenceNumbers: numbers,
        dependencies,
        feedback,
        picture: this.picture,
        timeout,
        maxOutputTokens: policy.outputTokens
          ? Math.floor(policy.outputTokens / policy.calls)
          : undefined,
        reservePercent: adapter.provider.kind === 'codex' ? policy.reservePercent : undefined,
        maxCents: policy.cents ? Math.floor(policy.cents / policy.calls) : undefined,
      };
      const attempt: WorkAttempt = {
        assignment: job.id,
        role: job.role,
        round: this.record.round,
        provider: providerID,
        providerKey: providerKey(adapter.provider),
        name: adapter.provider.name,
        started: Date.now(),
        state: 'running',
      };
      this.record.calls++;
      this.record.attempts.push(attempt);
      this.record.detail = adapter.provider.name + ' · ' + job.brief.slice(0, 140);
      this.notify();
      try {
        signal.throwIfAborted();
        if (this.verify) {
          const shared = numbers.map((number) => plan.evidence[number - 1]!);
          await waitForProvider(this.verify(adapter, shared, signal), signal);
          signal.throwIfAborted();
        }
        const result = await waitForProvider(
          adapter.execute(structuredClone(turn), signal),
          signal,
        );
        signal.throwIfAborted();
        if (Date.now() > this.deadline) {
          this.end('limit', 'Time limit reached.');
          signal.throwIfAborted();
        }
        const answer = workAnswerSchema.safeParse(result.answer);
        if (!answer.success || answer.data.citations.some((n) => !numbers.includes(n)))
          throw new WorkProblem(
            'The provider returned an invalid answer or an unknown evidence number.',
          );
        attempt.state = 'completed';
        attempt.answer = answer.data;
        attempt.usage = result.usage;
        attempt.ended = Date.now();
        this.notify();
        return answer.data;
      } catch (error) {
        signal.throwIfAborted();
        attempt.state = 'failed';
        attempt.ended = Date.now();
        if (error instanceof RetryableRequest) attempt.usage = error.usage;
        attempt.detail =
          error instanceof WorkProblem ? error.message : 'The provider did not return a result.';
        this.notify();
        if (
          !(error instanceof RetryableRequest) ||
          policy.mode === 'assist' ||
          retry >= policy.retries
        )
          throw error;
      }
    }
  }
}
