import { constants } from 'node:fs';
import { open, opendir, realpath } from 'node:fs/promises';
import path from 'node:path';
import {
  historyNames,
  type AgentSession,
  type HistorySource,
  sessionSummary,
} from '../../domain/agents/sessions';
import type { HistoricalConversation, HistorySnapshot } from './history';

import { itemIdentity } from '../../domain/files/item-identity';
import { fileStat, lstat } from '../files/stats';
import { historyID, localHistoryIndex } from './history-index';

type Entry = AgentSession['entries'][number];

async function sample(file: string, bytes: number, tail = false) {
  if ((await realpath(file)) !== file) throw new Error('History links are unavailable.');
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await fileStat(handle);
    if (!stat.isFile() || stat.nlink !== 1 || (process.getuid && stat.uid !== process.getuid()))
      throw new Error('Choose a local conversation.');
    const offset = tail ? Math.max(0, stat.size - bytes) : 0;
    const buffer = Buffer.alloc(Math.min(bytes, stat.size));
    const result = await handle.read(buffer, 0, buffer.length, offset);
    const end = await fileStat(handle);
    const current = await lstat(file);
    if (
      result.bytesRead !== buffer.length ||
      stat.size !== end.size ||
      stat.mtimeMs !== end.mtimeMs ||
      stat.ctimeMs !== end.ctimeMs ||
      itemIdentity(current) !== itemIdentity(end) ||
      current.ctimeMs !== end.ctimeMs ||
      end.nlink !== 1 ||
      (await realpath(file)) !== file
    )
      throw new Error('Conversation changed. Refresh the history.');
    const lines = buffer.toString('utf8').split('\n');
    if (offset) lines.shift();
    if (offset + buffer.length < stat.size) lines.pop();
    return {
      lines,
      version: [itemIdentity(stat), stat.size, stat.mtimeMs, stat.ctimeMs].join('/'),
      partial: stat.size > bytes,
      updated: stat.mtimeMs,
    };
  } finally {
    await handle.close();
  }
}

function title(text: unknown) {
  if (typeof text === 'string' && text.trim())
    return text.replace(/\s+/g, ' ').trim().slice(0, 155);
}
async function codexTitles(home: string) {
  const names = new Map<string, string>();
  const index = await sample(
    path.join(home, '.codex/session_index.jsonl'),
    4 * 1024 * 1024,
    true,
  ).catch(() => undefined);
  for (const line of index?.lines ?? []) {
    try {
      const row = JSON.parse(line);
      const name = title(row.thread_name);
      if (name && typeof row.id === 'string' && row.id.length <= 128) names.set(row.id, name);
    } catch {
      continue;
    }
  }
  return names;
}
function claudeRows(lines: string[]) {
  const entries: Entry[] = [];
  let directory = '',
    id = '',
    name: string | undefined;
  for (const line of lines) {
    if (!line || line.length > 128 * 1024) continue;
    try {
      const row = JSON.parse(line);
      if (row.isSidechain || row.isMeta) continue;
      if (row.type === 'custom-title') name = title(row.customTitle);
      const p = row.message;
      if (!p || !['user', 'assistant'].includes(row.type) || p.role !== row.type) continue;
      if (
        !id &&
        typeof row.sessionId === 'string' &&
        typeof row.cwd === 'string' &&
        path.isAbsolute(row.cwd)
      ) {
        id = row.sessionId;
        directory = row.cwd;
      }
      const content =
        typeof p.content === 'string'
          ? p.content
          : p.content
              .filter((part: { type: string }) => part.type === 'text')
              .map((part: { text: unknown }) => (typeof part.text === 'string' ? part.text : ''))
              .join(' ');
      if (
        !content.trim() ||
        /^(?:<local-command|<command-|<task-notification|<system-reminder|<teammate-message|This session is being continued)/.test(
          content.trim(),
        )
      )
        continue;
      entries.push({
        role: row.type,
        id: String(entries.length),
        text: content.trim().slice(0, 8000),
      });
    } catch {
      continue;
    }
  }
  return { id, directory, entries, name };
}

function codexRows(lines: string[]) {
  const entries: Entry[] = [];
  let directory = '',
    id = '',
    background = false;
  for (const line of lines) {
    if (!line || line.length > 128 * 1024) continue;
    try {
      const row = JSON.parse(line);
      const p = row.payload;
      if (row.type === 'session_meta' && !id && ['cli', 'vscode', 'exec'].includes(p.source)) {
        if (
          typeof p.cwd === 'string' &&
          path.isAbsolute(p.cwd) &&
          !/[\u0000-\u001f]/.test(p.cwd) &&
          p.cwd.length <= 32768
        )
          directory = p.cwd;
        if (typeof p.id === 'string') id = p.id;
        background = p.source === 'exec';
      }
      if (
        row.type !== 'response_item' ||
        p.type !== 'message' ||
        !['user', 'assistant'].includes(p.role) ||
        !Array.isArray(p.content)
      )
        continue;
      const content = p.content
        .filter(
          (part: { type: string }) =>
            part.type === (p.role === 'user' ? 'input_text' : 'output_text'),
        )
        .map((part: { text: unknown }) => (typeof part.text === 'string' ? part.text : ''))
        .join(' ')
        .trim();
      if (
        !content ||
        /^(?:# AGENTS\.md|<environment_context>|<turn_aborted>|<subagent_notification>|<permissions instructions>|<user_instructions>)/.test(
          content,
        )
      )
        continue;
      entries.push({ role: p.role, id: String(entries.length), text: content.slice(0, 8000) });
    } catch {
      continue;
    }
  }
  return { id, directory, entries, background };
}

async function conversation(
  file: string,
  source: HistorySource,
  names: Map<string, string>,
): Promise<HistoricalConversation | undefined> {
  const { lines, version, updated } = await sample(file, 65536);
  const rows = source === 'codex' ? codexRows : claudeRows;
  const info = rows(lines);
  const { id, directory, entries } = info;
  if (
    !id ||
    !directory ||
    /[\u0000-\u001f]/.test(directory) ||
    directory.length > 32768 ||
    !file.endsWith((source === 'codex' ? '-' : '/') + id + '.jsonl') ||
    !/^[-a-f0-9]{36}$/i.test(id)
  )
    return;
  const label =
    names.get(id) || ('name' in info && typeof info.name === 'string' ? info.name : undefined);
  const initial: AgentSession = {
    id: historyID(source, id, directory),
    externalID: id,
    history: source,
    clientID: 'history:' + source,
    clientName: historyNames[source],
    identity: '',
    reportHash: '',
    directory,
    background: 'background' in info && !!info.background,
    status: 'historical',
    updated,
    sequence: 0,
    entries: [],
    title:
      label ||
      title(entries.find((e) => e.role === 'user')?.text) ||
      historyNames[source] + ' · ' + id.slice(0, 8),
  };
  const summary = sessionSummary(initial);
  return {
    summary,
    async read() {
      const last = await sample(file, 1024 * 1024, true);
      if (last.version !== version)
        throw new Error('The conversation changed. Refresh the history.');
      const { entries: messages } = rows(last.lines);
      return {
        ...initial,
        partial:
          last.partial || messages.length > 100 || messages.some((m) => m.text.length === 8000),
        entries: messages.slice(-100),
      };
    },
  };
}
/** The complete lines in a conversation's last bytes, read as every history read is. */
export const conversationTail = async (file: string, bytes: number) =>
  (await sample(file, bytes, true)).lines;

/** One conversation's project, title and kind, for a watch that saw its file change. */
export async function describeConversation(home: string, file: string, source: 'codex' | 'claude') {
  const names = source === 'codex' ? await codexTitles(home) : new Map<string, string>();
  return (await conversation(file, source, names))?.summary;
}

export async function discoverHistory(
  home: string,
  source: HistorySource,
  signal: AbortSignal,
): Promise<HistorySnapshot> {
  if (source === 'agy') return localHistoryIndex(home, source, signal);
  const codex = source === 'codex';
  const names = codex ? await codexTitles(home) : new Map<string, string>();
  const root = path.join(home, codex ? '.codex/sessions' : '.claude/projects');
  const conversations: HistoricalConversation[] = [];
  const seen = new Set<string>();
  let skipped = 0,
    limited = false,
    checked = 0;
  const visit = async (directory: string, depth: number): Promise<void> => {
    if ((await realpath(directory)) !== directory)
      throw new Error('Choose a local history folder without links.');
    const folder = await opendir(directory);
    for await (const entry of folder) {
      signal.throwIfAborted();
      if (++checked > 12000 || conversations.length >= 2000) {
        limited = true;
        break;
      }
      const file = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) {
        skipped++;
        continue;
      }
      try {
        if (
          entry.isDirectory() &&
          (codex ? depth < 3 && /^\d{2,4}$/.test(entry.name) : depth === 0)
        )
          await visit(file, depth + 1);
        else if (
          entry.isFile() &&
          (codex ? /^rollout-.*\.jsonl$/ : /^[-a-f0-9]{36}\.jsonl$/i).test(entry.name)
        ) {
          const value = await conversation(file, source, names);
          if (value && !seen.has(value.summary.id)) {
            conversations.push(value);
            seen.add(value.summary.id);
          }
        }
      } catch {
        skipped++;
      }
    }
  };
  await visit(root, 0).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT')
      throw new Error('No ' + historyNames[source] + ' history found on this Mac.');
    throw error;
  });
  let warning: string | undefined;
  if (!codex) {
    const active = await localHistoryIndex(home, source, signal).catch(() => {
      warning = 'Saved conversations only. The Claude session list is unavailable.';
      return undefined;
    });
    for (const item of active?.conversations ?? []) {
      const existing = conversations.find((c) => c.summary.id === item.summary.id);
      if (!existing) conversations.push(item);
      else {
        const read = existing.read;
        const status = item.summary.status;
        existing.summary.status = status;
        existing.read = async () => ({ ...(await read()), status });
      }
    }
  }
  signal.throwIfAborted();
  return {
    conversations,
    connection: {
      source,
      count: conversations.length,
      skipped,
      limited,
      checked: Date.now(),
      warning,
    },
  };
}
