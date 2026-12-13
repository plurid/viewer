import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { authenticate, locate } from './harness/installation';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import {
  historyNames,
  sessionSummary,
  type HistorySource,
  type AgentSession,
} from '../../domain/agents/sessions';
import type { HistoricalConversation, HistorySnapshot } from './history';

export function historyID(source: HistorySource, id: string, directory: string) {
  const hex = createHash('sha256')
    .update(JSON.stringify([source, id, directory]))
    .digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    '5' + hex.slice(13, 16),
    'a' + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join('-');
}

function listed(
  source: HistorySource,
  id: string,
  directory: string,
  name: string | undefined,
  time: number,
  state?: string,
): HistoricalConversation {
  const session: AgentSession = {
    id: historyID(source, id, directory),
    directory,
    history: source,
    clientID: 'history:' + source,
    clientName: historyNames[source],
    externalID: id,
    updated: time,
    identity: '',
    reportHash: '',
    sequence: 0,
    entries: [],
    title:
      name?.replace(/\s+/g, ' ').trim().slice(0, 155) ||
      historyNames[source] + ' · ' + id.slice(0, 8),
    status:
      state === 'running' || state === 'working'
        ? 'working'
        : state === 'waiting' || state === 'failed' || state === 'done'
          ? state
          : 'unknown',
  };
  return { summary: sessionSummary(session), read: async () => session };
}

const activeSchema = z.object({
  sessionId: z.uuid(),
  cwd: z.string().min(1).max(32768),
  name: z.string().nullish(),
  state: z.string().optional(),
  startedAt: z.number().nonnegative(),
});
export function claudeList(output: string): HistoricalConversation[] {
  const rows: unknown = JSON.parse(output);
  if (!Array.isArray(rows)) throw new Error('Unrecognized Claude session list format.');
  const result: HistoricalConversation[] = [];
  for (const raw of rows.slice(0, 2000)) {
    const row = activeSchema.safeParse(raw);
    if (!row.success || !path.isAbsolute(row.data.cwd) || /[\u0000-\u001f]/.test(row.data.cwd))
      continue;
    const { sessionId, cwd, name, startedAt, state } = row.data;
    result.push(listed('claude', sessionId, cwd, name ?? undefined, startedAt, state));
  }
  return result;
}

export function antigravityList(output: string): HistorySnapshot {
  const lines = output.trim().split(/\r?\n/);
  const start = lines.findIndex((line) => /^ID\s+SIZE\s+MODIFIED\s+STATUS\s+TITLE\s*$/.test(line));
  if (start < 0 && !/^No (?:saved )?conversations\b/i.test(output.trim()))
    throw new Error('Unrecognized Antigravity conversation list format.');
  const conversations: HistoricalConversation[] = [];
  let skipped = 0;
  const seen = new Set<string>();
  for (const line of start < 0 ? [] : lines.slice(start + 1)) {
    if (!line.trim()) continue;
    const hit =
      /^([\da-f-]{36})\s+[\d.]+\s*[A-Za-z]+\s+(\d{4}-\d\d-\d\d \d\d:\d\d)\s+(\w+)\s*(.*?)\s*$/i.exec(
        line,
      );
    if (!hit || !z.uuid().safeParse(hit[1]).success || seen.has(hit[1]!)) {
      skipped++;
      continue;
    }
    const updated = Date.parse(hit[2]!.replace(' ', 'T'));
    if (!Number.isFinite(updated)) {
      skipped++;
      continue;
    }
    seen.add(hit[1]!);
    conversations.push(
      listed('agy', hit[1]!, '', hit[4] === '(untitled)' ? undefined : hit[4], updated, hit[3]),
    );
  }
  if (!conversations.length && skipped)
    throw new Error('Unrecognized Antigravity conversation list format.');
  return {
    conversations,
    connection: {
      source: 'agy',
      count: conversations.length,
      skipped,
      limited: conversations.length >= 2000,
      checked: Date.now(),
    },
  };
}

export async function localHistoryIndex(
  home: string,
  source: 'claude' | 'agy',
  signal: AbortSignal,
): Promise<HistorySnapshot> {
  if (process.platform !== 'darwin' || process.mas || home !== homedir())
    throw new Error('Provider session lists need the direct Mac build.');
  const file = path.join(home, '.local', 'bin', source);
  try {
    const client = await locate(source, home);
    if (!client) throw new Error();
    await authenticate(client, signal);
    const program = client.path;
    signal.throwIfAborted();
    // Only a fixed listing command can run. No project, shell, child process, write or network access.
    const profile =
      '(version 1)(allow default)(deny file-write* (require-not (literal "/dev/null")))(deny network*)(deny process-fork)(deny process-exec (require-not (literal ' +
      JSON.stringify(program) +
      ')))';
    const args =
      source === 'agy'
        ? ['conversations', 'list', '--sort', 'age', '--limit', '2000']
        : ['agents', '--json', '--all', '--setting-sources', ''];
    const { stdout } = await promisify(execFile)(
      '/usr/bin/sandbox-exec',
      ['-p', profile, program, ...args],
      {
        cwd: '/',
        env: {
          HOME: home,
          PATH: '/usr/bin:/bin',
          LANG: 'en_US.UTF-8',
          DISABLE_AUTOUPDATER: '1',
          DISABLE_TELEMETRY: '1',
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        },
        timeout: 10000,
        signal,
        killSignal: 'SIGKILL',
        maxBuffer: 4 * 1024 * 1024,
        encoding: 'utf8',
      },
    );
    if (source === 'agy') return antigravityList(stdout);
    const conversations = claudeList(stdout);
    return {
      conversations,
      connection: {
        source,
        count: conversations.length,
        skipped: 0,
        limited: conversations.length >= 2000,
        checked: Date.now(),
      },
    };
  } catch {
    signal.throwIfAborted();
    throw new Error(
      'Can’t read ' + historyNames[source] + ' sessions. Check the installation at ' + file + '.',
    );
  }
}
