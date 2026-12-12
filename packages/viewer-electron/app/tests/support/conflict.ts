import type { Operations } from '../../src/desktop/operations/operations';
import type { CollisionDecision } from '../../src/domain/contracts';

/** Answer the currently displayed prompt when testing the file change that follows it. */
export function answerConflict(
  service: Operations,
  id: string,
  decision: CollisionDecision,
  applyAll: boolean,
): void {
  const prompt = service.all().find((job) => job.id === id && job.collision);
  if (!prompt) throw new Error('Expected a pending file conflict.');
  service.resolve(id, decision, applyAll, prompt.revision);
}
