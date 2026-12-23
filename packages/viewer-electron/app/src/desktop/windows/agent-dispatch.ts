import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { CapturedTarget, CustomAction } from '@/domain/automation/actions';
import type { AgentNavigation } from '@/domain/agents/requests';
import type { DesktopEvent } from '@/domain/contracts';
import { asAgent } from '@/desktop/operations/actor';
import type { WindowRecords } from './window-records';
import type { WorkspaceSessions } from './workspace-sessions';

/** How long a window has to confirm an agent's action. */
const answerWithin = 25_000;
/** A second short of that, so the window never starts what was reported failed. */
const startWithin = 24_000;
const issuedLimit = 1000;

type AgentWork =
  | Omit<Extract<DesktopEvent, { type: 'agent-command' }>, 'id' | 'deadline'>
  | Omit<Extract<DesktopEvent, { type: 'agent-task' }>, 'id' | 'deadline'>;
interface DispatchPorts {
  records: Pick<WindowRecords, 'get' | 'window' | 'send'>;
  sessions: Pick<WorkspaceSessions, 'owner'>;
  customActions(): readonly CustomAction[];
}

/**
 * Agent work sent to a window, and whose authority a window's request has. The desktop issues each
 * dispatch an ID; a request that echoes it runs as the agent's, however late it comes
 * (docs/adr/0026-desktop-issued-agent-dispatch-ids.md).
 */
export class AgentDispatches {
  private readonly pending = new Map<string, { owner: number; finish(error?: string): void }>();
  /** Desktop-issued agent dispatch IDs retained per window so late echoed calls cannot elevate. */
  private readonly issued = new Map<string, number>();
  private readonly current = new AsyncLocalStorage<{ owner: number; dispatchID: string }>();

  constructor(private readonly ports: DispatchPorts) {}

  /** True when the current IPC request echoes a desktop-issued agent dispatch ID for `owner`.
   * Person-initiated actions in the same window never carry a dispatch ID and are not blocked. */
  isAgentDriven(owner: number): boolean {
    return this.current.getStore()?.owner === owner;
  }
  /** True while `owner` has a pending agent command, used only for the Start panel Run notice. */
  hasPending(owner: number): boolean {
    return [...this.pending.values()].some((item) => item.owner === owner);
  }

  /** Runs a command in the window its captured target came from. */
  async command(
    command: string,
    target: CapturedTarget,
    navigation?: AgentNavigation,
  ): Promise<void> {
    const owner = this.ports.sessions.owner(target.workspaceID);
    const record = owner === undefined ? undefined : this.ports.records.get(owner);
    const window = record?.window;
    if (target.originID && record?.originID !== target.originID)
      throw new Error(
        'The window this request came from has closed. Ask again from an open window.',
      );
    if (!window || window.isDestroyed())
      throw new Error('Open the workspace before running this action.');
    const action = this.ports.customActions().find((item) => 'custom.' + item.id === command);
    await this.send(window.webContents.id, {
      type: 'agent-command',
      command,
      target,
      navigation,
      ...(action ? { executor: action.executor } : {}),
    });
  }
  /** Sends work to a window and waits until it confirms it. */
  async send(owner: number, work: AgentWork): Promise<void> {
    const window = this.ports.records.window(owner);
    if (!window || window.isDestroyed()) throw new Error('The workspace window closed.');
    await new Promise<void>((resolve, reject) => {
      const id = randomUUID();
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.publishAuthority(owner);
        // The window may still run it later; say so rather than implying it did not happen.
        reject(
          new Error(
            'The workspace did not confirm this action within 25 seconds. It may still finish: check the affected files before requesting it again.',
          ),
        );
      }, answerWithin);
      timer.unref();
      this.issued.set(id, owner);
      if (this.issued.size > issuedLimit) this.issued.delete(this.issued.keys().next().value!);
      this.pending.set(id, {
        owner,
        finish: (error) => {
          clearTimeout(timer);
          this.pending.delete(id);
          this.publishAuthority(owner);
          if (error) reject(new Error(error));
          else resolve();
        },
      });
      this.publishAuthority(owner);
      this.ports.records.send(owner, { ...work, id, deadline: Date.now() + startWithin });
    });
  }
  /** The window's own word that it did what was sent, or why it could not. */
  acknowledge(id: string, sender: number, error?: string): void {
    const request = this.pending.get(id);
    if (!request || request.owner !== sender)
      throw new Error('Action acknowledgement is no longer available.');
    request.finish(error);
  }
  ownerClosed(owner: number): void {
    for (const request of this.pending.values())
      if (request.owner === owner)
        request.finish('The workspace closed before completing the action.');
  }
  close(): void {
    for (const request of this.pending.values())
      request.finish('The application closed before completing the action.');
  }

  /** The dispatch a request echoes, if any. One the desktop never issued to `sender` is refused. */
  admit(dispatchID: unknown, sender: number): string | undefined {
    if (dispatchID === undefined) return;
    if (typeof dispatchID !== 'string' || !dispatchID.length || dispatchID.length > 200)
      throw new Error('Invalid agent dispatch identifier.');
    const known =
      this.pending.get(dispatchID)?.owner === sender || this.issued.get(dispatchID) === sender;
    if (!known) throw new Error('Invalid agent dispatch identifier.');
    return dispatchID;
  }
  /** Runs a request as the agent's when it echoes an admitted dispatch, else as the person's. */
  run<T>(owner: number, dispatchID: string | undefined, work: () => T): T {
    return dispatchID ? this.current.run({ owner, dispatchID }, () => asAgent(work)) : work();
  }

  private publishAuthority(owner: number): void {
    this.ports.records.send(owner, {
      type: 'terminal-authority',
      agentDriven: this.hasPending(owner),
    });
  }
}
