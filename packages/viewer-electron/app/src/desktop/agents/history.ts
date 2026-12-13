import type {
  AgentSession,
  AgentSessionSummary,
  HistoryConnection,
  HistorySource,
} from '../../domain/agents/sessions';
import { discoverHistory } from './history-files';

export interface HistoricalConversation {
  summary: AgentSessionSummary;
  read(): Promise<AgentSession>;
}
export type HistorySnapshot = {
  conversations: HistoricalConversation[];
  connection: HistoryConnection;
};

export class ProjectHistory {
  private sources = new Map<HistorySource, HistorySnapshot>();
  private pending = new Map<HistorySource, AbortController>();
  constructor(
    private home: string,
    private confirm: (owner: number, source: HistorySource) => Promise<boolean>,
    private discover: typeof discoverHistory = discoverHistory,
  ) {}
  connections() {
    return [...this.sources.values()].map((item) => item.connection);
  }
  private *all() {
    for (const source of this.sources.values()) yield* source.conversations;
  }
  list() {
    return Array.from(this.all(), (item) => item.summary);
  }
  private lookup(id: string) {
    for (const session of this.all()) if (session.summary.id === id) return session;
  }
  has(id: string) {
    return !!this.lookup(id);
  }
  async read(id: string) {
    const entry = this.lookup(id);
    if (!entry) throw new Error('Connect this history to see the conversation.');
    const result = await entry.read();
    if (this.lookup(id) !== entry)
      throw new Error('The history changed. Open the conversation again.');
    return result;
  }
  async change(kind: 'connect' | 'refresh' | 'disconnect', source: HistorySource, owner: number) {
    if (kind === 'disconnect') {
      this.pending.get(source)?.abort();
      this.sources.delete(source);
      return;
    }
    if (this.pending.get(source) && !this.pending.get(source)?.signal.aborted)
      throw new Error('This history is already loading.');
    const controller = new AbortController();
    this.pending.set(source, controller);
    try {
      if (kind === 'refresh' && !this.sources.has(source))
        throw new Error('Connect the history before refreshing.');
      if (!this.sources.has(source) && !(await this.confirm(owner, source))) return;
      if (controller.signal.aborted) return;
      const snapshot = await this.discover(this.home, source, controller.signal);
      if (!controller.signal.aborted) this.sources.set(source, snapshot);
    } finally {
      if (this.pending.get(source) === controller) this.pending.delete(source);
    }
  }
}
