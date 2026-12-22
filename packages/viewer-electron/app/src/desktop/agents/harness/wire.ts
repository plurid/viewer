import { workAnswerSchema, type WorkUsage } from '@/domain/agents/delegation';
import {
  answerShape,
  RetryableRequest,
  WorkProblem,
  workInput,
  workInstructions,
  type WorkTurn,
} from '@/desktop/agents/work-adapter';
export type Message = Record<string, unknown>;
export type Send = (message: Message) => void;
export function fields(value: unknown): Message {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Message) : {};
}
export function requireID(value: unknown) {
  if (typeof value === 'string' && value.length > 0 && value.length <= 512) return value;
  throw new WorkProblem('The provider did not identify this session.');
}
export function amount(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}
export function usage(input: unknown): WorkUsage {
  const row = fields(input);
  return {
    inputTokens: amount(row.inputTokens ?? row.input_tokens),
    outputTokens: amount(row.outputTokens ?? row.output_tokens),
  };
}
export function parseAnswer(value: unknown) {
  try {
    if (typeof value === 'string') {
      const text = value
        .trim()
        .replace(/^```(?:json)?\s*/iu, '')
        .replace(/\s*```$/u, '');
      value = JSON.parse(text);
    }
    const answer = workAnswerSchema.safeParse(value);
    if (answer.success) return answer.data;
  } catch {
    /* No raw text from a protocol response reaches a diagnostic. */
  }
  throw new WorkProblem('The provider did not return a complete, structured answer.');
}
export function prompt(turn: WorkTurn) {
  return [
    workInstructions(turn),
    'Return only a JSON object matching this schema.',
    JSON.stringify(answerShape),
    JSON.stringify(workInput(turn)),
  ].join('\n');
}
export function fail(value: unknown): never {
  const error = fields(value);
  const code = error.code ?? error.codexErrorInfo;
  if (
    new Set<unknown>([429, -32005, 'usageLimitExceeded', 'rate_limit', 'rate_limit_error']).has(
      code,
    )
  )
    throw new RetryableRequest('The provider reached a quota or rate limit.');
  if (code === -32000 || code === 'authentication_failed' || code === 401)
    throw new WorkProblem('Sign in to this provider and try a new run.');
  throw new WorkProblem(
    'The installed agent could not finish this request. Check the version and sign-in.',
  );
}
export interface Protocol {
  start(): void;
  receive(message: Message): void;
  cancel(): void;
  result?: { answer: ReturnType<typeof parseAnswer>; usage: WorkUsage };
}
export function rejectRequest(send: Send, id: unknown) {
  send({ id, error: { code: -32601, message: 'This capability is unavailable.' } });
}
