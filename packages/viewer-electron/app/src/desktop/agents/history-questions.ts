import type { WatchedSource } from '@/domain/agents/notices';
import { records, time } from './history-turns';

/**
 * A question to the person that a conversation records without its answer. Only a tool that does
 * nothing but ask counts: its call is the client's own record of the question, and its result is
 * the record of the answer. Neither client records a permission prompt: the call that waits for
 * one looks the same as a call that is running, so it is never reported.
 */
export interface OpenQuestion {
  /** The client's ID of the call that asks. */
  call: string;
  /** When it was asked. */
  at: number;
}

/** Claude Code's tools that wait for the person: a question, and a plan to approve. */
const claudeQuestions = new Set(['AskUserQuestion', 'ExitPlanMode']);
/** Codex's tool that waits. Its `request_user_input_async` lets the turn go on, so it is none. */
const codexAsks = 'request_user_input';

/** The questions asked and not answered yet, by call, oldest first. */
type Asked = Map<string, number>;

function ask(asked: Asked, call: unknown, timestamp: unknown) {
  const at = time(timestamp);
  if (typeof call === 'string' && call && call.length <= 200 && Number.isFinite(at))
    asked.set(call, at);
}

function oldest(asked: Asked): OpenQuestion | undefined {
  for (const [call, at] of asked) return { call, at };
}

type Part = Record<string, unknown>;

/** The parts of a Claude Code message. A message that is plain text has none. */
function parts(row: Record<string, unknown>): Part[] {
  const content = (row.message as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(content)) return [];
  return content.filter((part): part is Part => !!part && typeof part === 'object');
}

const messageID = (row: Record<string, unknown>) =>
  (row.message as { id?: unknown } | undefined)?.id;

export function claudeQuestion(lines: string[]): OpenQuestion | undefined {
  const asked: Asked = new Map();
  let reply: unknown;
  for (const row of records(lines)) {
    // a helper asks the agent that started it, and the client's own notes answer nothing
    if (row.isSidechain || row.isMeta) continue;
    if (row.type === 'user') {
      const answers = parts(row).filter((part) => part.type === 'tool_result');
      for (const answer of answers) asked.delete(String(answer.tool_use_id));
      // the person's next prompt, or their interruption, leaves no question open
      if (!answers.length) asked.clear();
    } else if (row.type === 'assistant') {
      // each part of one reply is a line of its own; another reply means the turn went on
      if (messageID(row) !== reply) asked.clear();
      reply = messageID(row);
      for (const part of parts(row))
        if (part.type === 'tool_use' && claudeQuestions.has(String(part.name)))
          ask(asked, part.id, row.timestamp);
    }
  }
  return oldest(asked);
}

/** Codex events after which no question of the turn before is open. */
const codexBoundaries = new Set(['task_started', 'task_complete', 'turn_aborted', 'user_message']);

export function codexQuestion(lines: string[]): OpenQuestion | undefined {
  const asked: Asked = new Map();
  for (const row of records(lines)) {
    const payload = row.payload as Record<string, unknown> | undefined;
    if (!payload) continue;
    if (row.type === 'event_msg') {
      if (codexBoundaries.has(String(payload.type))) asked.clear();
    } else if (row.type === 'response_item') {
      if (payload.type === 'function_call' && payload.name === codexAsks)
        ask(asked, payload.call_id, row.timestamp);
      else if (payload.type === 'function_call_output') asked.delete(String(payload.call_id));
    }
  }
  return oldest(asked);
}

export const openQuestion = (source: WatchedSource, lines: string[]) =>
  source === 'codex' ? codexQuestion(lines) : claudeQuestion(lines);
