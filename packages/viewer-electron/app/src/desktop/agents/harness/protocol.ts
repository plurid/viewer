import type { WorkProvider } from '@/domain/agents/delegation';
import { WorkProblem, type WorkTurn } from '@/desktop/agents/work-adapter';
import { ClaudeProtocol } from './claude';
import { AcpProtocol } from './acp';
import { CodexProtocol } from './codex';
import { fields, type Protocol, type Send } from './wire';

export type HarnessKind = Exclude<WorkProvider['kind'], 'model'>;
export class HarnessProtocol {
  private readonly protocol: Protocol;
  private state: 'idle' | 'running' | 'closed' = 'idle';
  private messages = 0;
  constructor(kind: HarnessKind, cwd: string, turn: WorkTurn, send: Send) {
    if (kind === 'codex') this.protocol = new CodexProtocol(cwd, turn, send);
    else if (kind === 'claude') this.protocol = new ClaudeProtocol(turn, send);
    else this.protocol = new AcpProtocol(cwd, turn, send);
  }
  get result() {
    return this.protocol.result;
  }
  start() {
    if (this.state !== 'idle') throw new WorkProblem('This session has already started.');
    this.state = 'running';
    this.protocol.start();
  }
  receive(message: unknown) {
    if (this.state !== 'running') return;
    if (++this.messages > 12000) throw new WorkProblem('The provider sent too many updates.');
    this.protocol.receive(fields(message));
    if (this.protocol.result) this.state = 'closed';
  }
  cancel() {
    if (this.state !== 'running') return;
    this.state = 'closed';
    this.protocol.cancel();
  }
}
