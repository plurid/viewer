import type { ApiHandlers } from './schemas';
import type { Operations } from '@/desktop/operations/operations';
import type { OperationPlans } from '@/desktop/operations/operation-plans';
import type { Checkpoints } from '@/desktop/operations/checkpoints';
import type { OperationRequest } from '@/domain/contracts';

type OperationHandlers = Pick<
  ApiHandlers,
  | 'operate'
  | 'jobs'
  | 'dismissJobs'
  | 'cancelJob'
  | 'pauseJob'
  | 'resolveCollision'
  | 'undo'
  | 'redo'
  | 'operationPlan'
  | 'checkpoints'
>;
interface OperationPorts {
  operations: Pick<
    Operations,
    'start' | 'load' | 'all' | 'dismiss' | 'cancel' | 'pause' | 'resolve' | 'undo' | 'redo'
  >;
  plans: Pick<OperationPlans, 'request'>;
  checkpoints: Pick<Checkpoints, 'list' | 'estimate' | 'remove' | 'restore'>;
  /** The window is carrying out an agent's command: what it starts is the agent's. */
  isAgent(owner: number): boolean;
  /** The person's native answer: a checkpoint's private copy is erased, never moved to the Trash. */
  confirmCheckpointRemoval(owner: number): Promise<boolean>;
  recorded?(request: OperationRequest, id: string): Promise<void>;
}

/** A checkpoint is restored through the operations queue, as an ordinary file operation. */
export function createOperationHandlers(ports: OperationPorts): OperationHandlers {
  const requirePerson = (owner: number) => {
    if (ports.isAgent(owner))
      throw new Error('Only the person can resolve conflicts, undo files or approve a file plan.');
  };
  return {
    operate: async ([request], owner) => {
      const agent = ports.isAgent(owner);
      if (agent && request.kind === 'trash')
        throw new Error('Agents need a separate Trash review for these paths.');
      const id = ports.operations.start(request, agent ? 'agent' : 'person');
      await ports.recorded?.(request, id);
      return id;
    },
    jobs: async () => {
      await ports.operations.load();
      return ports.operations.all();
    },
    dismissJobs: ([ids]) => ports.operations.dismiss(ids),
    cancelJob: ([id]) => ports.operations.cancel(id),
    pauseJob: ([id, paused]) => ports.operations.pause(id, paused),
    resolveCollision: ([id, decision, applyAll, revision], owner) => {
      requirePerson(owner);
      return ports.operations.resolve(id, decision, applyAll, revision);
    },
    undo: ([id], owner) => {
      requirePerson(owner);
      return ports.operations.undo(id);
    },
    redo: ([id], owner) => {
      requirePerson(owner);
      return ports.operations.redo(id);
    },
    operationPlan: ([request], owner) => {
      if (
        request.kind === 'apply' ||
        (request.kind === 'prepare' && request.intents.some((intent) => intent.kind === 'trash'))
      )
        requirePerson(owner);
      return ports.plans.request(request);
    },
    checkpoints: async ([request], owner) => {
      if (request.kind === 'list') return ports.checkpoints.list();
      if (request.kind === 'estimate') return ports.checkpoints.estimate(request.paths);
      requirePerson(owner);
      if (request.kind === 'remove') {
        if (await ports.confirmCheckpointRemoval(owner)) await ports.checkpoints.remove(request.id);
        return null;
      }
      return ports.checkpoints.restore(request.id, request.destination, ports.operations);
    },
  };
}
