import { lstat } from '@/desktop/files/stats';
import { itemIdentity } from '@/domain/files/item-identity';
import { createHash, randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import {
  agentSessionSchema,
  sessionReportSchema,
  sessionSummary,
  type AgentSession,
  type SessionReport,
  type SessionRequest,
  type SessionReply,
} from '@/domain/agents/sessions';
import type { AgentCoordinator } from './coordinator';
import type { ProjectHistory } from './history';
import { SeenSessionStore } from './seen-sessions';
import { DocumentStore } from '@/desktop/persistence/document-store';

const schema = z
  .array(agentSessionSchema)
  .max(100)
  .refine(
    (value) => JSON.stringify(value).length <= 8 * 1024 * 1024,
    'Agent session storage reached its 8 MiB limit.',
  );
/** Only the client's explicit reports belong in the persisted store. */
export class AgentSessions {
  private store: DocumentStore<AgentSession[]>;
  private seen: SeenSessionStore;
  private writing: Promise<unknown> = Promise.resolve();
  constructor(
    directory: string,
    private changed: (id: string) => void,
    private history?: ProjectHistory,
    private work?: Pick<AgentCoordinator, 'sessions' | 'session'>,
    /** An accepted report that changed a session, with the status it had before. */
    private reported?: (
      session: ReturnType<typeof sessionSummary>,
      previous?: AgentSession['status'],
    ) => void,
  ) {
    this.store = new DocumentStore(path.join(directory, 'agent-sessions-v1.json'), (value) =>
      schema.parse(value),
    );
    this.seen = new SeenSessionStore(directory);
  }
  report(
    clientID: string,
    clientName: string,
    input: SessionReport,
    authorize: (file: string) => Promise<string>,
  ): Promise<ReturnType<typeof sessionSummary>> {
    const work = this.writing
      .catch(() => {})
      .then(async () => {
        const report = sessionReportSchema.parse(input);
        const directory = await authorize(report.directory);
        // Authorize first. Its canonical path can hide a link at the submitted name.
        const submitted = path.resolve(report.directory);
        const info = await lstat(submitted);
        if (!info.isDirectory() || info.isSymbolicLink())
          throw new Error('Choose an ordinary session folder.');
        const identity = itemIdentity(info);
        const entries = await Promise.all(
          report.entries.map(async (entry) => ({
            ...entry,
            ...(entry.links
              ? {
                  links: await Promise.all(
                    entry.links.map(async (link) => ({
                      ...link,
                      path: await authorize(link.path),
                    })),
                  ),
                }
              : {}),
          })),
        );
        // Repeat checks after asynchronous authorization; a grant can be revoked while a report waits.
        const current = await lstat(submitted);
        if (
          !current.isDirectory() ||
          (await authorize(report.directory)) !== directory ||
          itemIdentity(current) !== identity ||
          itemIdentity(await lstat(directory)) !== identity
        )
          throw new Error('The session folder changed. Report again.');
        const values = (await this.store.load()) ?? [];
        const existing = values.find(
          (value) => value.clientID === clientID && value.externalID === report.sessionID,
        );
        const hash = createHash('sha256').update(JSON.stringify(report)).digest('hex');
        let retained = values;
        let evicted: AgentSession | undefined;
        if (existing) {
          if (existing.directory !== directory || existing.identity !== identity)
            throw new Error('This session belongs to another checkout. Use a new session ID.');
          if (report.sequence === existing.sequence && existing.reportHash === hash)
            return sessionSummary(existing);
          if (report.sequence <= existing.sequence)
            throw new Error('A newer session report is already stored.');
        } else if (values.length >= 100) {
          evicted = values
            .filter((value) => value.status === 'done' || value.status === 'failed')
            .sort((left, right) => left.updated - right.updated)[0];
          if (!evicted) throw new Error('Viewer supports up to 100 reported agent sessions.');
          retained = values.filter((value) => value.id !== evicted!.id);
        }
        const kept = [...(existing?.entries ?? [])];
        for (const entry of entries) {
          const previous = kept.find((value) => value.id === entry.id);
          if (previous && JSON.stringify(previous) !== JSON.stringify(entry))
            throw new Error('A reported message ID cannot be rewritten.');
          if (!previous) kept.push(entry);
        }
        const session: AgentSession = {
          id: existing?.id ?? randomUUID(),
          clientID,
          clientName,
          externalID: report.sessionID,
          directory,
          identity,
          title: report.title,
          sequence: report.sequence,
          status: report.status,
          updated: Date.now(),
          reportHash: hash,
          entries: kept,
        };
        await this.store.save(
          existing
            ? retained.map((value) => (value.id === existing.id ? session : value))
            : [...retained, session],
        );
        if (evicted) this.changed(evicted.id);
        this.changed(session.id);
        this.reported?.(sessionSummary(session), existing?.status);
        return sessionSummary(session);
      });
    this.writing = work;
    return work;
  }
  async request(request: SessionRequest, owner?: number): Promise<SessionReply> {
    if (request.kind === 'seen') {
      await this.seen.report(request.sessions);
      return { kind: 'seen' };
    }
    if (request.kind !== 'list' && request.kind !== 'read') {
      if (!this.history || owner === undefined)
        throw new Error('Local project history is unavailable in this window.');
      await this.history.change(request.kind, request.source, owner);
      this.changed('history');
      return this.request({ kind: 'list' }, owner);
    }
    await this.writing.catch(() => {});
    const values = (await this.store.load()) ?? [];
    if (request.kind === 'list') {
      const directory = request.directory ? await realpath(request.directory) : undefined;
      const sessions = [
        ...values.map(sessionSummary),
        ...(this.history?.list() ?? []),
        ...(owner && this.work ? await this.work.sessions(owner) : []),
      ]
        .filter((value) => !directory || value.directory === directory)
        .sort((left, right) => right.updated - left.updated);
      return {
        kind: 'list',
        ...(this.history ? { connections: this.history.connections() } : {}),
        sessions: await this.seen.mark(sessions),
      };
    }
    const session = values.find((value) => value.id === request.id);
    if (!session && this.history?.has(request.id))
      return { kind: 'session', session: await this.history.read(request.id) };
    if (!session && owner && this.work) {
      const run = await this.work.session(owner, request.id);
      if (run) return { kind: 'session', session: run };
    }
    if (!session) throw new Error('Viewer has no record of this agent session.');
    return { kind: 'session', session };
  }
  flush() {
    return Promise.allSettled([this.writing, this.seen.flush()]).then(() => {});
  }
}
