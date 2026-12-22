import { WorkProblem, type WorkTurn } from '@/desktop/agents/work-adapter';
import {
  fields,
  fail,
  parseAnswer,
  prompt,
  rejectRequest,
  requireID,
  usage,
  type Message,
  type Protocol,
  type Send,
} from './wire';

/** The client offers neither file nor terminal capabilities. Only the assigned session can answer. */
export class AcpProtocol implements Protocol {
  private session = '';
  private step = 0;
  private text = '';
  private readonly send: Send;
  result?: Protocol['result'];
  constructor(
    private cwd: string,
    private turn: WorkTurn,
    send: Send,
  ) {
    this.send = (message) => send({ jsonrpc: '2.0', ...message });
  }
  start() {
    this.step = 1;
    this.send({
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'viewer', version: '1.0.0' },
      },
    });
  }
  cancel() {
    if (this.session) this.send({ method: 'session/cancel', params: { sessionId: this.session } });
  }
  receive({ method, id, params, error, result }: Message) {
    if (method !== undefined) {
      if (id !== undefined) {
        if (method === 'session/request_permission')
          this.send({ id, result: { outcome: { outcome: 'cancelled' } } });
        else rejectRequest(this.send, id);
        return;
      }
      const p = fields(params);
      if (!this.session || method !== 'session/update' || p.sessionId !== this.session) return;
      const update = fields(p.update),
        content = fields(update.content);
      if (
        update.sessionUpdate === 'agent_message_chunk' &&
        content.type === 'text' &&
        typeof content.text === 'string'
      ) {
        this.text += content.text;
        if (this.text.length > 128000)
          throw new WorkProblem('The provider exceeded the answer size limit.');
      }
      if (update.sessionUpdate === 'tool_call' && update.status === 'in_progress')
        throw new WorkProblem('The agent tried to use a tool. This run accepts answers only.');
      return;
    }
    if (id !== this.step) return;
    this.step++;
    if (error) fail(error);
    const data = fields(result);
    if (id === 1) {
      if (data.protocolVersion !== 1)
        throw new WorkProblem('The agent did not confirm the requested ACP version.');
      if (
        this.turn.picture &&
        fields(fields(data.agentCapabilities).promptCapabilities).image !== true
      )
        throw new WorkProblem('The agent cannot receive a picture. No brief was sent.');
      this.send({ id: 2, method: 'session/new', params: { cwd: this.cwd, mcpServers: [] } });
    } else if (id === 2) {
      this.session = requireID(data.sessionId);
      const picture = this.turn.picture;
      const parts: Message[] = [{ type: 'text', text: prompt(this.turn) }];
      if (picture)
        parts.push({
          type: 'image',
          mimeType: picture.type,
          data: Buffer.from(picture.data).toString('base64'),
        });
      this.send({
        id: 3,
        method: 'session/prompt',
        params: { sessionId: this.session, prompt: parts },
      });
    } else if (id === 3) {
      if (data.stopReason !== 'end_turn') fail(data);
      this.result = { answer: parseAnswer(this.text), usage: usage(data.usage) };
    }
  }
}
