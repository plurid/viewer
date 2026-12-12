import type { HandoffNesting } from '../../../domain/fabrication/handoff';

/**
 * NESTINGS READY TO SAVE: each thickness's nesting a Layout plane has checked, or one nested for a
 * handoff without a plane (headless.ts), by its drawings, as Save nesting would write it. A
 * fabrication handoff saves these as its cut sheets; the operation checks each drawing's version
 * again before anything is written.
 */
const prepared = new Map<string, { nesting: HandoffNesting; owner?: string }>();
/** Nestings kept, the oldest forgotten first. */
const limit = 32;
/** What `preparedNestings` gives until the next change, so a view can subscribe to it. */
let snapshot: readonly HandoffNesting[] = [];
const listeners = new Set<() => void>();
const key = (nesting: HandoffNesting) =>
  JSON.stringify(nesting.sources.map((source) => source.path).sort());
function changed(): void {
  snapshot = [...prepared.values()].map((item) => item.nesting);
  for (const listener of listeners) listener();
}

/** Invalidate just the edited tab. A newer layout of the same drawings may belong to another plane. */
export function invalidateNesting(owner: string): void {
  for (const [id, entry] of prepared)
    if (entry.owner === owner) {
      prepared.delete(id);
      changed();
      return;
    }
}
export function prepareNesting(nesting: HandoffNesting, owner?: string): void {
  const id = key(nesting);
  if (owner)
    for (const [previous, item] of prepared) if (item.owner === owner) prepared.delete(previous);
  prepared.delete(id);
  prepared.set(id, { nesting: structuredClone(nesting), owner });
  if (prepared.size > limit) prepared.delete(prepared.keys().next().value!);
  changed();
}
/** The nestings ready, oldest first. */
export const preparedNestings = (): readonly HandoffNesting[] => snapshot;
export function subscribeNestings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function forgetNestings(): void {
  prepared.clear();
  changed();
}
