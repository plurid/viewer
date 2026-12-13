import { describe, expect, it } from 'vitest';
import { HarnessProtocol } from '../src/desktop/agents/harness/protocol';
import type { WorkTurn } from '../src/desktop/agents/work-adapter';
const answer = { text: 'Found four parts', outcome: 'complete', citations: [1] };
const turn: WorkTurn = {
  providerID: 'fixture',
  goal: 'Count items',
  assignment: { id: 'one', provider: 'fixture', brief: 'Count', after: [], role: 'work' },
  advice: false,
  timeout: 60000,
  evidence: [{ name: 'Quote', text: 'Sensitive quote' }],
  dependencies: [],
};
function setup(kind: 'codex' | 'claude' | 'agy' | 'acp') {
  const sent: Record<string, unknown>[] = [];
  const protocol = new HarnessProtocol(kind, '/private/fixture', turn, (m) => sent.push(m));
  protocol.start();
  return { sent, protocol };
}
const started = {
  id: 2,
  result: {
    thread: { id: 't', ephemeral: true },
    cwd: '/private/fixture',
    approvalPolicy: 'untrusted',
    sandbox: { type: 'readOnly', networkAccess: false },
    instructionSources: [],
  },
};
describe('Codex app-server', () => {
  it('starts a new restricted thread before sharing anything and accepts only its completed turn', () => {
    const { sent, protocol } = setup('codex');
    expect(sent[0]).toMatchObject({ method: 'initialize' });
    protocol.receive({ id: 1, result: { userAgent: 'test' } });
    expect(sent).toContainEqual(
      expect.objectContaining({
        method: 'thread/start',
        params: expect.objectContaining({
          ephemeral: true,
          sandbox: 'read-only',
          approvalPolicy: 'untrusted',
        }),
      }),
    );
    expect(JSON.stringify(sent)).not.toContain('Sensitive');
    protocol.receive(started);
    expect(sent.at(-1)).toMatchObject({ method: 'turn/start', params: { threadId: 't' } });
    expect(JSON.stringify(sent.at(-1))).toContain('Sensitive quote');
    protocol.receive({ id: 3, result: { turn: { id: 'a' } } });
    const params = { threadId: 't', turnId: 'a' };
    protocol.receive({
      method: 'thread/tokenUsage/updated',
      params: { ...params, tokenUsage: { last: { inputTokens: 123, outputTokens: 24 } } },
    });
    protocol.receive({
      method: 'item/completed',
      params: { ...params, item: { type: 'agentMessage', text: JSON.stringify(answer) } },
    });
    expect(protocol.result).toBeUndefined();
    protocol.receive({
      method: 'turn/completed',
      params: { threadId: 't', turn: { id: 'a', status: 'completed' } },
    });
    expect(protocol.result).toMatchObject({
      answer,
      usage: { inputTokens: 123, outputTokens: 24 },
    });
  });
  it('fails closed on broadened permissions and unexpected context', () => {
    for (const data of [
      { thread: { id: 'x', ephemeral: false } },
      { cwd: '/other' },
      { sandbox: { type: 'workspaceWrite' } },
      { sandbox: { type: 'readOnly', networkAccess: true } },
      { instructionSources: ['/other/AGENTS.md'] },
    ]) {
      const { sent, protocol } = setup('codex');
      protocol.receive({ id: 1, result: {} });
      expect(() => protocol.receive({ id: 2, result: { ...started.result, ...data } })).toThrow();
      expect(JSON.stringify(sent)).not.toContain('Sensitive');
    }
  });
  it('declines approvals, has no tool channel and interrupts the precise turn', () => {
    const { sent, protocol } = setup('codex');
    protocol.receive({ id: 1, result: {} });
    protocol.receive(started);
    protocol.receive({ id: 3, result: { turn: { id: 'a' } } });
    protocol.receive({ id: 95, method: 'item/commandExecution/requestApproval', params: {} });
    expect(sent.at(-1)).toMatchObject({ id: 95, result: { decision: 'decline' } });
    protocol.receive({ id: 96, method: 'item/tool/call', params: {} });
    expect(sent.at(-1)).toMatchObject({ id: 96, error: expect.anything() });
    protocol.cancel();
    expect(sent.at(-1)).toMatchObject({
      method: 'turn/interrupt',
      params: { threadId: 't', turnId: 'a' },
    });
  });
});

it('uses Claude stream input, refuses tool access and reports measured costs', () => {
  const { sent, protocol } = setup('claude');
  expect(sent[0]).toMatchObject({ type: 'control_request', request: { subtype: 'initialize' } });
  protocol.receive({
    type: 'control_response',
    response: { request_id: sent[0]?.request_id, subtype: 'success', response: {} },
  });
  expect(sent.at(-1)).toMatchObject({ type: 'user', message: { role: 'user' } });
  protocol.receive({
    type: 'control_request',
    request_id: '42',
    request: { subtype: 'can_use_tool', tool_name: 'Bash' },
  });
  expect(sent.at(-1)).toMatchObject({
    type: 'control_response',
    response: { request_id: '42', response: { behavior: 'deny' } },
  });
  protocol.receive({
    type: 'result',
    subtype: 'success',
    is_error: false,
    structured_output: answer,
    total_cost_usd: 0.023,
    usage: { input_tokens: 88, output_tokens: 42 },
  });
  expect(protocol.result).toEqual({
    answer,
    usage: { cents: 2.3, inputTokens: 88, outputTokens: 42 },
  });
});

it.each(['agy', 'acp'] as const)(
  'handles %s session updates without reading thoughts or another thread',
  (kind) => {
    const { sent, protocol } = setup(kind);
    expect(sent[0]).toMatchObject({
      jsonrpc: '2.0',
      method: 'initialize',
      params: { clientCapabilities: {} },
    });
    protocol.receive({ id: 1, result: { protocolVersion: 1, agentCapabilities: {} } });
    expect(sent.at(-1)).toMatchObject({
      method: 'session/new',
      params: { cwd: '/private/fixture', mcpServers: [] },
    });
    protocol.receive({ id: 2, result: { sessionId: 'new' } });
    expect(sent.at(-1)).toMatchObject({ method: 'session/prompt', params: { sessionId: 'new' } });
    protocol.receive({
      id: 11,
      method: 'session/request_permission',
      params: { options: [{ optionId: 'always', kind: 'allow_always' }] },
    });
    expect(sent.at(-1)).toMatchObject({ id: 11, result: { outcome: { outcome: 'cancelled' } } });
    protocol.receive({ id: 12, method: 'terminal/create', params: {} });
    expect(sent.at(-1)).toMatchObject({ id: 12, error: expect.anything() });
    const update = (text: string, sessionId = 'new', sessionUpdate = 'agent_message_chunk') => ({
      method: 'session/update',
      params: { sessionId, update: { sessionUpdate, content: { type: 'text', text } } },
    });
    protocol.receive(update('secret', 'other'));
    protocol.receive(update('thoughts', 'new', 'agent_thought_chunk'));
    protocol.receive(update(JSON.stringify(answer).slice(0, 5)));
    protocol.receive(update(JSON.stringify(answer).slice(5)));
    protocol.receive({ id: 3, result: { stopReason: 'end_turn' } });
    expect(protocol.result?.answer).toEqual(answer);
  },
);
it('cancels the owned ACP session once and discards late results', () => {
  const { sent, protocol } = setup('agy');
  protocol.receive({ id: 1, result: { protocolVersion: 1 } });
  protocol.receive({ id: 2, result: { sessionId: 'new' } });
  protocol.cancel();
  protocol.cancel();
  expect(sent.filter((m) => m.method === 'session/cancel')).toEqual([
    { jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: 'new' } },
  ]);
  protocol.receive({ id: 3, result: { stopReason: 'end_turn' } });
  expect(protocol.result).toBeUndefined();
});

it('holds the brief until Codex confirms the approved remaining quota across its windows', () => {
  const sent: Record<string, unknown>[] = [];
  const protocol = new HarnessProtocol(
    'codex',
    '/private/fixture',
    { ...turn, reservePercent: 15 },
    (m) => sent.push(m),
  );
  protocol.start();
  protocol.receive({ id: 1, result: {} });
  const check = sent.at(-1)!;
  expect(check.method).toBe('account/rateLimits/read');
  expect(() =>
    protocol.receive({
      id: check.id,
      result: {
        rateLimits: {
          primary: { usedPercent: 54 },
          secondary: { usedPercent: 93, resetsAt: 2094444900 },
        },
      },
    }),
  ).toThrow(/quota/);
  expect(JSON.stringify(sent)).not.toContain('Sensitive');
});
it('reports actual quota events alongside token use without assuming a quota for unknown accounts', () => {
  const { protocol } = setup('codex');
  protocol.receive({ id: 1, result: {} });
  protocol.receive(started);
  protocol.receive({ id: 3, result: { turn: { id: 'a' } } });
  protocol.receive({
    method: 'account/rateLimits/updated',
    params: { rateLimits: { primary: { usedPercent: 73, resetsAt: 2094444900 } } },
  });
  const params = { threadId: 't', turnId: 'a' };
  protocol.receive({
    method: 'thread/tokenUsage/updated',
    params: { ...params, tokenUsage: { last: { inputTokens: 123, outputTokens: 24 } } },
  });
  protocol.receive({
    method: 'item/completed',
    params: { ...params, item: { type: 'agentMessage', text: JSON.stringify(answer) } },
  });
  protocol.receive({
    method: 'turn/completed',
    params: { threadId: 't', turn: { id: 'a', status: 'completed' } },
  });
  expect(protocol.result?.usage).toEqual({
    remainingPercent: 27,
    resetAt: 2094444900000,
    inputTokens: 123,
    outputTokens: 24,
  });
});
it('ignores a result for another Claude session', () => {
  const { protocol, sent } = setup('claude');
  protocol.receive({
    type: 'control_response',
    response: { request_id: sent[0]?.request_id, subtype: 'success' },
  });
  protocol.receive({ type: 'system', subtype: 'init', session_id: 'a' });
  const response = {
    type: 'result',
    subtype: 'success',
    is_error: false,
    structured_output: answer,
  };
  protocol.receive({ ...response, session_id: 'b' });
  expect(protocol.result).toBeUndefined();
  protocol.receive({ ...response, session_id: 'a' });
  expect(protocol.result?.answer).toEqual(answer);
});
