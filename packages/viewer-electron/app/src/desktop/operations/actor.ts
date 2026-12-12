import { AsyncLocalStorage } from 'node:async_hooks';

export type OperationActor = 'person' | 'agent';

const origin = new AsyncLocalStorage<OperationActor>();

/** This is desktop request context. No settings or renderer arguments can grant an exception. */
export function asAgent<T>(work: () => T): T {
  return origin.run('agent', work);
}

export function agentOperation() {
  return origin.getStore() === 'agent';
}

/** The queue can start in a different request than the work it eventually runs. */
export function runQueuedOperation<T>(actor: OperationActor, work: () => T): T {
  return origin.run(actor, work);
}

export function requirePersonForRemoval() {
  if (agentOperation())
    throw Object.assign(new Error('Agents need a separate Trash review for each removal.'), {
      code: 'AGENT_REMOVAL_BLOCKED',
    });
}
