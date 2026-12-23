import { watch } from 'node:fs';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { historyNames } from '@/domain/agents/sessions';
import { questionNotice, turnNotice } from '@/domain/agents/notices';
import type { AgentNotice, WatchedSource } from '@/domain/agents/notices';
import { conversationTail, describeConversation } from './history-files';
import { openQuestion } from './history-questions';
import { turnEnd } from './history-turns';

/** Where each client keeps its conversations, and which files there are whole conversations:
 * a Claude Code helper's transcript lies deeper and is no conversation of the person's. */
const layouts: Record<WatchedSource, { folder: string; file: RegExp }> = {
  codex: { folder: '.codex/sessions', file: /^(?:\d{2,4}\/){0,3}rollout-[^/]+\.jsonl$/ },
  claude: { folder: '.claude/projects', file: /^[^/]+\/[-a-f0-9]{36}\.jsonl$/i },
};

/** Reports each file that changed under `root`, by its path from there. */
export type TreeWatch = (
  root: string,
  changed: (file: string) => void,
  failed: () => void,
) => { close(): void };

const watchTree: TreeWatch = (root, changed, failed) => {
  const watcher = watch(root, { recursive: true, persistent: false }, (_event, name) => {
    if (typeof name === 'string') changed(name.split(path.sep).join('/'));
  });
  watcher.on('error', failed);
  return watcher;
};

interface Ports {
  notice(notice: AgentNotice): void;
  /** A watch ended by itself. */
  stopped(source: WatchedSource, message: string): void;
  /** How long a conversation rests before its turn counts as ended: a client that goes on after
   * a reply, as a hook can make it, writes again sooner. */
  settle?: number;
  watch?: TreeWatch;
}

interface Watched {
  root: string;
  started: number;
  watcher: { close(): void };
}
interface Conversation {
  source: WatchedSource;
  timer?: ReturnType<typeof setTimeout>;
  /** When the last turn the person was told about ended. */
  told: number;
  /** The call that asked the last question the person was told about. */
  asked?: string;
}
/** How much of a conversation's end is read for what happened last. */
const tailBytes = 256 * 1024;

/**
 * Notices a turn ending, or a question left open, in a conversation the person runs in another
 * client. It reads a changed conversation's last bytes for the client's own record of either, and
 * tells of what happened after the watch began. A conversation that was only edited, or that has
 * gone quiet, says nothing.
 */
export class HistoryWatch {
  private sources = new Map<WatchedSource, Watched>();
  private conversations = new Map<string, Conversation>();
  private closed = false;
  constructor(
    private home: string,
    private ports: Ports,
  ) {}
  watching(): WatchedSource[] {
    return [...this.sources.keys()];
  }
  async start(source: WatchedSource): Promise<void> {
    if (this.closed || this.sources.has(source)) return;
    const root = path.join(this.home, layouts[source].folder);
    const actual = await realpath(root).catch(() => undefined);
    if (!actual) throw new Error('No ' + historyNames[source] + ' history found on this Mac.');
    if (actual !== root) throw new Error('Choose a local history folder without links.');
    if (this.closed || this.sources.has(source)) return;
    const watcher = (this.ports.watch ?? watchTree)(
      root,
      (name) => this.changed(source, root, name),
      () => {
        if (!this.sources.has(source)) return;
        this.stop(source);
        this.ports.stopped(
          source,
          'Viewer stopped watching ' + historyNames[source] + ' conversations. Turn it on again.',
        );
      },
    );
    this.sources.set(source, { root, started: Date.now(), watcher });
  }
  stop(source: WatchedSource): void {
    this.sources.get(source)?.watcher.close();
    this.sources.delete(source);
    for (const [file, conversation] of this.conversations)
      if (conversation.source === source) {
        clearTimeout(conversation.timer);
        this.conversations.delete(file);
      }
  }
  close(): void {
    this.closed = true;
    for (const source of this.watching()) this.stop(source);
  }
  private changed(source: WatchedSource, root: string, name: string) {
    if (!layouts[source].file.test(name)) return;
    const file = path.join(root, name);
    const conversation = this.conversations.get(file) ?? { source, told: 0 };
    clearTimeout(conversation.timer);
    conversation.timer = setTimeout(() => {
      conversation.timer = undefined;
      void this.check(file, conversation);
    }, this.ports.settle ?? 2000);
    conversation.timer.unref?.();
    // the conversation that changed last is forgotten last
    this.conversations.delete(file);
    this.conversations.set(file, conversation);
    for (const [other, rested] of this.conversations) {
      if (this.conversations.size <= 400) break;
      if (!rested.timer) this.conversations.delete(other);
    }
  }
  private async check(file: string, conversation: Conversation) {
    const { source } = conversation;
    const watched = this.sources.get(source);
    if (!watched) return;
    try {
      const lines = await conversationTail(file, tailBytes);
      const end = turnEnd(source, lines);
      if (end && end.at > watched.started && end.at > conversation.told) {
        const described = await this.describe(file, source, watched);
        if (!described || end.at <= conversation.told) return;
        conversation.told = end.at;
        this.ports.notice(turnNotice(source, described, end.at, end.failed));
        return;
      }
      const question = openQuestion(source, lines);
      if (!question || question.at <= watched.started || question.call === conversation.asked)
        return;
      const described = await this.describe(file, source, watched);
      if (!described) return;
      // the person may have answered while the title was read
      const current = openQuestion(source, await conversationTail(file, tailBytes));
      if (current?.call !== question.call || this.sources.get(source) !== watched) return;
      if (question.call === conversation.asked) return;
      conversation.asked = question.call;
      this.ports.notice(questionNotice(source, described, question.call));
    } catch {
      // A conversation still being written fails its read; its next change checks it again.
    }
  }
  /** The conversation's project and title, unless it is a background run, which reports to the
   * agent that started it, or the watch ended while they were read. */
  private async describe(file: string, source: WatchedSource, watched: Watched) {
    const described = await describeConversation(this.home, file, source);
    if (!described || described.background) return;
    return this.sources.get(source) === watched ? described : undefined;
  }
}
