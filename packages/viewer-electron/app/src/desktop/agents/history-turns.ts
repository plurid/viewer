import type { WatchedSource } from '@/domain/agents/notices';

/** When the latest turn in a conversation's last lines ended, and whether it ended in an error. */
export interface TurnEnd {
  at: number;
  failed: boolean;
}

/** The records in a conversation's lines. A line that is too long or no record is skipped. */
export function records(lines: string[]) {
  const parsed: Record<string, unknown>[] = [];
  for (const line of lines) {
    if (!line || line.length > 128 * 1024) continue;
    try {
      const row: unknown = JSON.parse(line);
      if (row && typeof row === 'object' && !Array.isArray(row))
        parsed.push(row as Record<string, unknown>);
    } catch {
      continue;
    }
  }
  return parsed;
}

/** When a record was written, or not a number. */
export const time = (value: unknown) =>
  typeof value === 'string' ? Date.parse(value) : Number.NaN;

/**
 * Claude Code writes each reply with how it stopped. A reply that stopped to use a tool goes on;
 * any other ends the turn, until a prompt or a tool result follows. A long turn also writes its
 * duration, which ends it for a client that records no stop reason.
 */
export function claudeTurnEnd(lines: string[]): TurnEnd | undefined {
  let end: TurnEnd | undefined;
  // when the reply that the conversation now ends with was written
  let replied = Number.NaN;
  for (const row of records(lines)) {
    if (row.isSidechain) continue;
    if (row.type === 'user') {
      // notes the client writes for itself start no turn
      if (row.isMeta) continue;
      end = undefined;
      replied = Number.NaN;
    } else if (row.type === 'assistant') {
      const at = time(row.timestamp);
      if (!Number.isFinite(at)) continue;
      replied = at;
      const message = row.message as { stop_reason?: unknown } | undefined;
      const reason = message?.stop_reason;
      end =
        typeof reason === 'string' && reason !== 'tool_use' && reason !== 'pause_turn'
          ? { at, failed: row.isApiErrorMessage === true }
          : undefined;
    } else if (row.type === 'system' && row.subtype === 'turn_duration') {
      // a turn the person interrupted ends with their line, not a reply, and is no news
      if (!end && Number.isFinite(replied)) end = { at: replied, failed: false };
    }
  }
  return end;
}

/** Codex records each turn's start, its completion and its interruption as events. */
export function codexTurnEnd(lines: string[]): TurnEnd | undefined {
  let end: TurnEnd | undefined;
  for (const row of records(lines)) {
    if (row.type !== 'event_msg') continue;
    const kind = (row.payload as { type?: unknown } | undefined)?.type;
    if (kind === 'task_complete') {
      const at = time(row.timestamp);
      end = Number.isFinite(at) ? { at, failed: false } : undefined;
    } else if (kind === 'task_started' || kind === 'turn_aborted' || kind === 'user_message')
      end = undefined;
  }
  return end;
}

export const turnEnd = (source: WatchedSource, lines: string[]) =>
  source === 'codex' ? codexTurnEnd(lines) : claudeTurnEnd(lines);
