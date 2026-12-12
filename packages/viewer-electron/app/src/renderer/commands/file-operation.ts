import type { RendererOperationRequest } from '../../domain/contracts';
import { withAgentDispatch } from '../app/agent-dispatch';
import type { CommandContext } from './registry';

/** Carry the originating request through a dialog or an earlier job without tagging other work. */
export function operateFrom(context: CommandContext, request: RendererOperationRequest) {
  return withAgentDispatch(context.agentDispatchID, () => window.viewer.operate(request));
}
