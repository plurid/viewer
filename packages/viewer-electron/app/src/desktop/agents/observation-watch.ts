import {
  nextTrigger,
  type ObservationFrame,
  type WatchOptions,
  type WatchSummary,
} from '../../domain/agents/observation';
import type { Sample, Sharing } from './observation';

export class ObservationWatch {
  readonly summary: WatchSummary;
  private tick?: ReturnType<typeof setTimeout>;
  private expiry?: ReturnType<typeof setTimeout>;
  private controller = new AbortController();
  private trigger: { signature: Uint8Array; matching: boolean };
  private latest?: ObservationFrame;
  constructor(
    private readonly options: WatchOptions,
    baseline: Sample,
    private readonly capture: (signal: AbortSignal) => Promise<Sample>,
    private readonly isActive: () => boolean,
    private readonly changed: (watch: WatchSummary) => void,
    private readonly sharing?: Sharing,
  ) {
    const start = Date.now();
    this.summary = {
      id: options.id,
      runID: sharing?.id,
      name: baseline.frame.name,
      state: 'watching',
      detail: 'Watching the selected region.',
      start,
      end: start + options.minutes * 60000,
      checked: 0,
      matches: 0,
      limit: options.limit,
      sharing: options.sharing,
    };
    this.trigger = { signature: baseline.signature, matching: false };
  }
  get active() {
    return !this.controller.signal.aborted;
  }
  status() {
    return { kind: 'status' as const, watch: { ...this.summary }, frame: this.latest };
  }
  start() {
    if (this.sharing?.signal?.aborted) return this.finish('The agent run ended.', false);
    this.sharing?.signal?.addEventListener(
      'abort',
      () => this.finish('The agent run ended.', false),
      { once: true },
    );
    this.expiry = setTimeout(
      () => this.finish('Time limit reached.', true),
      this.options.minutes * 60000,
    );
    this.expiry.unref?.();
    this.schedule();
  }
  resume() {
    if (!this.active || this.summary.state !== 'review')
      throw new Error('This watch is no longer waiting for review.');
    this.latest = undefined;
    this.summary.state = 'watching';
    this.summary.detail = 'Watching the selected region.';
    this.schedule();
  }
  stop() {
    this.latest = undefined;
    this.finish('Stopped by you.', true);
  }
  private finish(detail: string, cancel: boolean, blocked = false) {
    if (!this.active) return;
    clearTimeout(this.tick);
    clearTimeout(this.expiry);
    this.summary.state = blocked ? 'blocked' : 'finished';
    this.summary.detail = detail;
    this.controller.abort();
    if (cancel) this.sharing?.stop();
    if (blocked) this.latest = undefined;
    this.changed({ ...this.summary });
  }
  private schedule() {
    if (!this.active) return;
    this.changed({ ...this.summary });
    if (this.summary.state === 'review') return;
    this.tick = setTimeout(() => void this.check(), this.options.seconds * 1000);
    this.tick.unref?.();
  }
  private valid() {
    if (!this.active) return false;
    if (!this.isActive()) this.finish('Window access ended.', true, true);
    else if (Date.now() >= this.summary.end) this.finish('Time limit reached.', true);
    return this.active;
  }
  private async check() {
    const { signal } = this.controller;
    if (!this.valid()) return;
    try {
      const { frame, signature } = await this.capture(signal);
      if (!this.valid()) return;
      this.summary.checked++;
      const { state, fire } = nextTrigger(this.options, this.trigger, signature, frame.text);
      this.trigger = state;
      if (fire) {
        this.summary.matches++;
        this.latest = frame;
        if (this.sharing) {
          this.summary.detail = 'Waiting for the approved provider.';
          this.changed({ ...this.summary });
          const receipt = await this.sharing.send(frame);
          if (!this.valid()) return;
          this.summary.runID = receipt.id;
          if (receipt.done) return this.finish('The agent run ended.', false);
          this.summary.detail = 'Result ready in Agent Runs.';
        } else if (this.options.sharing === 'review') {
          this.summary.state = 'review';
          this.summary.detail = 'Review the matching snapshot before resuming.';
        } else this.summary.detail = 'A new snapshot is available on this Mac.';
        if (this.summary.matches >= this.options.limit)
          return this.finish('Snapshot limit reached.', false);
      }
      this.schedule();
    } catch {
      if (this.active)
        this.finish(
          'Capture or sharing stopped. Check the original window and permissions.',
          true,
          true,
        );
    }
  }
}
