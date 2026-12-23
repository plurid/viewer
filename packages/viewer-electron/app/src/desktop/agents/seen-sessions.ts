import path from 'node:path';
import { newSince, seenSessionsSchema, withSeen } from '@/domain/agents/seen-sessions';
import type { SeenReport, SeenSessions } from '@/domain/agents/seen-sessions';
import type { AgentSessionSummary } from '@/domain/agents/sessions';
import { DocumentStore } from '@/desktop/persistence/document-store';

/**
 * Remembers which sessions the person has seen, across restarts, so a list can mark what is new.
 * It is a reading aid: when its file cannot be read, nothing is marked and it starts again.
 */
export class SeenSessionStore {
  private store: DocumentStore<SeenSessions>;
  private seen: SeenSessions | null = null;
  private loaded?: Promise<void>;
  private writing: Promise<void> = Promise.resolve();
  constructor(directory: string) {
    this.store = new DocumentStore(path.join(directory, 'agent-seen-v1.json'), (value) =>
      seenSessionsSchema.parse(value),
    );
  }
  private ready(): Promise<void> {
    return (this.loaded ??= this.store.load().then(
      (value) => {
        this.seen = value;
      },
      () => {},
    ));
  }
  /** The same sessions, those that are new to the person marked with since when. */
  async mark(sessions: AgentSessionSummary[]): Promise<AgentSessionSummary[]> {
    await this.ready();
    const marks = newSince(sessions, this.seen);
    return sessions.map((session) => {
      const since = marks.get(session.id);
      return since === undefined ? session : { ...session, newSince: since };
    });
  }
  /** These sessions were on the person's screen. */
  report(report: SeenReport): Promise<void> {
    const work = this.writing
      .catch(() => {})
      .then(async () => {
        await this.ready();
        const next = withSeen(this.seen, report, Date.now());
        if (!next || next === this.seen) return;
        await this.store.save(next);
        this.seen = next;
      });
    this.writing = work;
    return work;
  }
  flush(): Promise<void> {
    return this.writing.catch(() => {});
  }
}
