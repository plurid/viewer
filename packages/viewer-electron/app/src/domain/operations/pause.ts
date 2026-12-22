/**
 * Whether a copy is to stand still. Whoever moves its bytes waits here between two blocks and
 * before the next file, so nothing is half done while it waits: what is copied so far keeps its
 * hidden name, and the copy goes on from there.
 */
export class PauseSwitch {
  private gate: { opened: Promise<void>; open(): void } | undefined;
  private rests = 0;
  private listeners = new Set<(paused: boolean) => void>();

  /** `rested` hears each time the work comes to a stop. */
  constructor(private readonly rested: () => void = () => {}) {}

  get paused(): boolean {
    return !!this.gate;
  }
  /** Paused, and the work has come to a stop: until then it is still at its last block. */
  get resting(): boolean {
    return this.paused && this.rests > 0;
  }

  set(paused: boolean): void {
    if (paused === this.paused) return;
    if (paused) {
      let open!: () => void;
      const opened = new Promise<void>((resolve) => (open = resolve));
      this.gate = { opened, open };
    } else {
      this.gate?.open();
      this.gate = undefined;
    }
    for (const listener of this.listeners) listener(paused);
  }
  listen(listener: (paused: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Says that the work stands still, wherever it runs, until the answer is called. */
  rest(): () => void {
    this.rests++;
    this.rested();
    let ended = false;
    return () => {
      if (!ended) this.rests--;
      ended = true;
    };
  }
  /** Waits while paused; a cancel ends the wait with the signal's reason. */
  async wait(signal?: AbortSignal): Promise<void> {
    while (this.gate) {
      signal?.throwIfAborted();
      const { opened } = this.gate;
      const end = this.rest();
      let stop!: () => void;
      const stopped = new Promise<void>((resolve) => (stop = resolve));
      signal?.addEventListener('abort', stop, { once: true });
      try {
        await Promise.race([opened, stopped]);
      } finally {
        signal?.removeEventListener('abort', stop);
        end();
      }
    }
    signal?.throwIfAborted();
  }
}
