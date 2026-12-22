import { sameJSON } from '@/domain/json';

/**
 * A list of recent things every window shares: the latest first, without repeats. Each window
 * merges what another saved with what it has not saved yet, so a use is never lost and an item one
 * window removed does not come back from the other.
 */
export class SharedHistory {
  private baseline: string[] = [];
  private generation = 0;

  constructor(readonly limit: number) {}

  /** Starts from what is saved. */
  reset(items: readonly string[] = []): void {
    this.baseline = [...items];
    this.generation++;
  }

  /** Called before a save: the function it returns takes what was sent as saved. */
  sending(items: readonly string[] = []): () => void {
    const generation = this.generation;
    return () => {
      // another window's list arrived meanwhile, and is the newer baseline
      if (this.generation === generation) this.reset(items);
    };
  }

  merge(local: string[] | undefined, peer: string[] | undefined): string[] | undefined {
    const peerItems = peer ?? [];
    const peerChanged = !sameJSON(peerItems, this.baseline);
    if (local === undefined && peer === undefined) {
      if (this.baseline.length) this.reset();
      return undefined;
    }
    const localItems = local ?? [];
    if (sameJSON(localItems, this.baseline)) {
      if (peerChanged) this.reset(peerItems);
      return peer;
    }
    const earlier = new Map(this.baseline.map((item, index) => [item, index]));
    const wanted = new Set(localItems);
    const removed = new Set(this.baseline.filter((item) => !wanted.has(item)));
    // unsaved uses stay ahead of the other window's, so a debounced save survives its broadcast
    const unsaved = localItems.filter((item, index) => {
      const before = earlier.get(item);
      return before === undefined || index < before;
    });
    const merged = new Set([...unsaved, ...peerItems.filter((item) => !removed.has(item))]);
    if (peerChanged) this.reset(peerItems);
    return [...merged].slice(0, this.limit);
  }
}
