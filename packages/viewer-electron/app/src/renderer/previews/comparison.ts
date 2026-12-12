import type { PreviewContext } from './contracts';

const sharedKeys = ['pdf.page', 'image.pan', 'image.zoom', 'model.camera'];

/** A comparison owns its own view state. Only the tile being manipulated can lead a sync,
 * so a shorter PDF clamping its page cannot move the source document back. */
export class ComparisonViews {
  private values: Map<string, unknown>[] = [];
  private listeners: Map<string, (value: unknown) => void>[] = [];
  leader = 0;
  enabled = false;

  tile(index: number): NonNullable<PreviewContext['state']> {
    const values = (this.values[index] = new Map<string, unknown>());
    const listeners = (this.listeners[index] = new Map<string, (value: unknown) => void>());
    return {
      get: (key) => values.get(key),
      set: (key, value) => {
        values.set(key, value);
        if (this.enabled && this.leader === index && sharedKeys.includes(key))
          queueMicrotask(() => this.send(index, key, value));
      },
      subscribe: (key, receive) => {
        listeners.set(key, receive);
        if (this.enabled && this.leader !== index && this.values[this.leader]?.has(key))
          this.send(this.leader, key, this.values[this.leader]!.get(key));
        return () => {
          listeners.delete(key);
        };
      },
    };
  }
  private send(from: number, key: string, value: unknown) {
    if (!this.enabled || this.leader !== from) return;
    this.listeners.forEach((listeners, index) => {
      const receive = listeners.get(key);
      if (index === from || !receive) return;
      if (key !== 'model.camera') this.values[index]!.set(key, value);
      receive(value);
    });
  }
  sync(enabled: boolean) {
    this.enabled = enabled;
    if (enabled)
      for (const key of sharedKeys) {
        const value = this.values[this.leader]?.get(key);
        if (value !== undefined) this.send(this.leader, key, value);
      }
  }
  positions() {
    return this.values.map((values) =>
      Object.fromEntries(
        [...values].filter(([key]) => sharedKeys.includes(key) || key === 'pdf.view'),
      ),
    );
  }
}
