type Work = () => unknown;

/**
 * Stops services one step after another, each step whatever the ones before it did, and keeps every
 * failure for the end. The caller's list is the order.
 */
export class ServiceShutdown {
  /** What is still stopping, by its code: a Quit that takes long names it in the log. */
  readonly waiting = new Set<string>();
  private readonly failures: unknown[] = [];

  /** One step. The next waits for it, and goes ahead if it fails. */
  async step(work: Work): Promise<void> {
    try {
      await this.named(work);
    } catch (error) {
      this.failures.push(error);
    }
  }
  /** Services that stop side by side, as one step. */
  async together(works: readonly Work[]): Promise<void> {
    const results = await Promise.allSettled(
      works.map((work) => Promise.resolve().then(() => this.named(work))),
    );
    for (const result of results)
      if (result.status === 'rejected') this.failures.push(result.reason);
  }
  /** Reports every step that failed, once all have run. */
  finish(): void {
    if (this.failures.length)
      throw new AggregateError(this.failures, 'Desktop services failed to stop.');
  }

  private async named(work: Work): Promise<void> {
    const name = String(work).slice(0, 200);
    this.waiting.add(name);
    try {
      await work();
    } finally {
      this.waiting.delete(name);
    }
  }
}
