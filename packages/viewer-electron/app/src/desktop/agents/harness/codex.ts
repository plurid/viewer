import {
  answerShape,
  RetryableRequest,
  WorkProblem,
  type WorkTurn,
} from '@/desktop/agents/work-adapter';
import type { WorkUsage } from '@/domain/agents/delegation';
import {
  fail,
  fields,
  parseAnswer,
  prompt,
  rejectRequest,
  requireID,
  usage,
  type Message,
  type Protocol,
  type Send,
} from './wire';

export const codexRestrictions = {
  'features.shell_tool': false,
  'features.unified_exec': false,
  'features.shell_snapshot': false,
  'features.plugins': false,
  'features.hooks': false,
  'features.multi_agent': false,
  'features.remote_plugin': false,
  'features.memories': false,
  web_search: 'disabled',
};
function quota(value: unknown): WorkUsage {
  const limits = fields(value);
  let minimum: WorkUsage = {};
  for (const entry of [limits.primary, limits.secondary]) {
    const { usedPercent, resetsAt } = fields(entry);
    if (
      typeof usedPercent !== 'number' ||
      !Number.isFinite(usedPercent) ||
      usedPercent < 0 ||
      usedPercent > 100
    )
      continue;
    const remainingPercent = Math.floor(100 - usedPercent);
    if (minimum.remainingPercent !== undefined && minimum.remainingPercent <= remainingPercent)
      continue;
    const resetAt =
      typeof resetsAt === 'number' &&
      Number.isSafeInteger(resetsAt) &&
      resetsAt > 0 &&
      resetsAt < 8640000000000
        ? resetsAt * 1000
        : undefined;
    minimum = { remainingPercent, resetAt };
  }
  return minimum;
}
export class CodexProtocol implements Protocol {
  private thread = '';
  private active = '';
  private step = 0;
  private checking = false;
  private text = '';
  private usage: WorkUsage = {};
  result?: Protocol['result'];
  constructor(
    private cwd: string,
    private turn: WorkTurn,
    private send: Send,
  ) {}
  start() {
    this.step = 1;
    this.send({
      id: 1,
      method: 'initialize',
      params: { clientInfo: { name: 'viewer', version: '1.0.0', title: 'Viewer' } },
    });
  }
  cancel() {
    if (this.thread && this.active)
      this.send({
        id: 4,
        method: 'turn/interrupt',
        params: { threadId: this.thread, turnId: this.active },
      });
  }
  private deny({ id, method }: Message) {
    if (
      method === 'item/commandExecution/requestApproval' ||
      method === 'item/fileChange/requestApproval'
    )
      this.send({ id, result: { decision: 'decline' } });
    else if (method === 'item/permissions/requestApproval')
      this.send({ id, result: { permissions: {}, scope: 'turn' } });
    else if (method === 'applyPatchApproval' || method === 'execCommandApproval')
      this.send({ id, result: { decision: 'denied' } });
    else rejectRequest(this.send, id);
  }
  private openThread() {
    this.send({
      id: 2,
      method: 'thread/start',
      params: {
        cwd: this.cwd,
        ephemeral: true,
        sandbox: 'read-only',
        approvalPolicy: 'untrusted',
        config: codexRestrictions,
      },
    });
  }
  private reply({ id, error, result }: Message) {
    if (this.checking) {
      if (id !== 5) return;
      this.checking = false;
      this.usage = quota(fields(result).rateLimits);
      if (error || this.usage.remainingPercent === undefined)
        throw new RetryableRequest(
          'Codex could not confirm the requested quota. No brief was sent.',
        );
      if (this.usage.remainingPercent <= (this.turn.reservePercent ?? 0))
        throw new RetryableRequest(
          'Codex reached the requested quota reserve. No brief was sent.',
          this.usage,
        );
      this.openThread();
      return;
    }
    if (id !== this.step) return;
    if (error) fail(error);
    if (!result || typeof result !== 'object') fail(null);
    this.step++;
    const data = fields(result);
    switch (id) {
      case 1:
        this.send({ method: 'initialized' });
        if (this.turn.reservePercent) {
          this.checking = true;
          this.send({ id: 5, method: 'account/rateLimits/read', params: {} });
        } else this.openThread();
        return;
      case 2: {
        const thread = fields(data.thread),
          sandbox = fields(data.sandbox);
        if (
          data.cwd !== this.cwd ||
          thread.ephemeral !== true ||
          sandbox.type !== 'readOnly' ||
          sandbox.networkAccess !== false ||
          data.approvalPolicy !== 'untrusted' ||
          !Array.isArray(data.instructionSources) ||
          data.instructionSources.length
        )
          throw new WorkProblem(
            'Codex did not confirm an isolated, read-only thread. No brief was sent.',
          );
        this.thread = requireID(thread.id);
        const picture = this.turn.picture;
        const input: Message[] = [{ type: 'text', text: prompt(this.turn), text_elements: [] }];
        if (picture)
          input.push({
            type: 'image',
            url: 'data:' + picture.type + ';base64,' + Buffer.from(picture.data).toString('base64'),
          });
        this.send({
          id: 3,
          method: 'turn/start',
          params: { threadId: this.thread, input, outputSchema: answerShape },
        });
        return;
      }
      case 3:
        this.active = requireID(fields(data.turn).id);
        return;
    }
  }
  receive(message: Message) {
    if (message.id !== undefined) {
      if (message.method !== undefined) this.deny(message);
      else this.reply(message);
      return;
    }
    const p = fields(message.params);
    if (message.method === 'account/rateLimits/updated')
      this.usage = { ...this.usage, ...quota(p.rateLimits) };
    if (!this.active || p.threadId !== this.thread) return;
    if (message.method === 'turn/completed') {
      const turn = fields(p.turn);
      if (turn.id !== this.active) return;
      if (turn.status !== 'completed' || turn.error) fail(turn.error);
      this.result = { answer: parseAnswer(this.text), usage: this.usage };
      return;
    }
    if (p.turnId !== this.active) return;
    if (message.method === 'thread/tokenUsage/updated')
      this.usage = { ...this.usage, ...usage(fields(p.tokenUsage).last) };
    if (message.method === 'error' && !p.willRetry) fail(p.error);
    const item = fields(p.item);
    if (
      message.method === 'item/completed' &&
      item.type === 'agentMessage' &&
      item.phase !== 'commentary' &&
      typeof item.text === 'string'
    )
      this.text = item.text;
    if (
      message.method === 'item/started' &&
      [
        'commandExecution',
        'fileChange',
        'mcpToolCall',
        'dynamicToolCall',
        'collabAgentToolCall',
        'webSearch',
      ].includes(String(item.type))
    )
      throw new WorkProblem('Codex requested a tool. This run accepts answers only.');
  }
}
