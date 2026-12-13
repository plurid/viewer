import { randomUUID } from 'node:crypto';
import { WorkProblem, RetryableRequest, type WorkTurn } from '../work-adapter';
import {
  fail,
  fields,
  parseAnswer,
  prompt,
  requireID,
  usage,
  type Message,
  type Protocol,
  type Send,
} from './wire';

export class ClaudeProtocol implements Protocol {
  private readonly init = randomUUID();
  private running = false;
  private session?: string;
  result?: Protocol['result'];
  constructor(
    private turn: WorkTurn,
    private send: Send,
  ) {}
  start() {
    this.send({
      type: 'control_request',
      request_id: this.init,
      request: { subtype: 'initialize' },
    });
  }
  cancel() {
    this.send({
      type: 'control_request',
      request_id: randomUUID(),
      request: { subtype: 'interrupt' },
    });
  }
  receive(message: Message) {
    if (message.type === 'control_request') {
      const request_id = requireID(message.request_id);
      const response =
        fields(message.request).subtype === 'can_use_tool'
          ? {
              subtype: 'success',
              request_id,
              response: { behavior: 'deny', message: 'This assignment allows answers only.' },
            }
          : { subtype: 'error', request_id, error: 'This capability is unavailable.' };
      this.send({ type: 'control_response', response });
      return;
    }
    if (message.type === 'control_response' && !this.running) {
      const response = fields(message.response);
      if (response.request_id !== this.init) return;
      if (response.subtype !== 'success') fail(response);
      const picture = this.turn.picture;
      const content: Message[] = [{ type: 'text', text: prompt(this.turn) }];
      if (picture)
        content.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: picture.type,
            data: Buffer.from(picture.data).toString('base64'),
          },
        });
      this.running = true;
      this.send({
        type: 'user',
        message: { role: 'user', content },
        session_id: '',
        parent_tool_use_id: null,
      });
      return;
    }
    if (!this.running) return;
    if (this.session && message.session_id !== this.session) return;
    if (message.type === 'system' && message.subtype === 'init')
      this.session = requireID(message.session_id);
    if (
      message.type === 'rate_limit_event' &&
      fields(message.rate_limit_info).status === 'rejected'
    )
      throw new RetryableRequest('Claude reached a rate limit.');
    if (message.type === 'result') {
      if (message.subtype === 'error_max_budget_usd')
        throw new WorkProblem('Claude reached the approved spending limit.');
      if (message.subtype !== 'success' || message.is_error !== false) fail(message);
      const measured = usage(message.usage);
      if (
        typeof message.total_cost_usd === 'number' &&
        Number.isFinite(message.total_cost_usd) &&
        message.total_cost_usd >= 0
      )
        measured.cents = Math.round(message.total_cost_usd * 1e8) / 1e6;
      this.result = {
        answer: parseAnswer(message.structured_output ?? message.result),
        usage: measured,
      };
    }
  }
}
