import path from 'node:path';
import { z } from 'zod';
import {
  noticeRequestSchema,
  noticeText,
  reportNotice,
  sampleNotice,
  watchedSources,
  watchedSourceSchema,
  workNotice,
} from '../../domain/agents/notices';
import type {
  AgentNotice,
  NoticeRequest,
  NoticeState,
  NoticeText,
  WatchedSource,
} from '../../domain/agents/notices';
import type { WorkState, WorkSummary } from '../../domain/agents/delegation';
import type { AgentSession, AgentSessionSummary } from '../../domain/agents/sessions';
import { errorMessage } from '../../domain/errors';
import { DocumentStore } from '../persistence/document-store';
import { HistoryWatch } from './history-watch';
import type { TreeWatch } from './history-watch';

const approvalsSchema = z.strictObject({
  watch: z.array(watchedSourceSchema).max(watchedSources.length),
});
type Approvals = z.infer<typeof approvalsSchema>;

interface Ports {
  /** `settings.notifications`, or nothing while the configuration cannot be read. */
  settings(): { agents: boolean; spoken: boolean } | undefined;
  person(owner: number): boolean;
  /** The person's answer to a system dialog about watching one client's conversations. */
  confirm(owner: number, source: WatchedSource): Promise<boolean>;
  /** Shows a system notification, without its sound when `quiet`. Absent where the build shows
   * none. */
  show?(text: NoticeText, quiet: boolean, opened: () => void, failed: () => void): void;
  /** Says a line in the system voice. Absent where the build has none. */
  speak?(line: string): void;
  /** Dictation is recording: a spoken line would be heard as the person's words. */
  recording?(): boolean;
  /** The person clicked the notification. */
  open(notice: AgentNotice): void;
  /** What Settings shows has changed. */
  changed(): void;
}

/**
 * Tells the person when an agent finishes or needs them: one of Viewer's runs, a session a
 * connected client reports, or a conversation in a client Viewer watches. A notice never starts,
 * resumes or approves anything.
 *
 * Whether notices show is a setting. Watching a client's conversations reads the person's files
 * outside any folder they opened, so that approval is theirs alone: a system dialog, kept in
 * private data where config.jsonc, an imported configuration and agents cannot write it.
 */
export class AgentNotices {
  private store: DocumentStore<Approvals>;
  private loaded?: Promise<void>;
  private approved: WatchedSource[] = [];
  private watch?: HistoryWatch;
  private runs = new Map<string, WorkState>();
  private told: string[] = [];
  private problems: NoticeState['problems'] = {};
  private failure?: string;
  private configuring: Promise<void> = Promise.resolve();
  private closed = false;
  constructor(
    directory: string,
    private ports: Ports,
    /** Where the clients keep their conversations. Absent where the build cannot read them. */
    history?: { home: string; settle?: number; watch?: TreeWatch },
  ) {
    this.store = new DocumentStore(path.join(directory, 'agent-notices-v1.json'), (value) =>
      approvalsSchema.parse(value),
    );
    if (history)
      this.watch = new HistoryWatch(history.home, {
        settle: history.settle,
        watch: history.watch,
        notice: (notice) => this.deliver(notice),
        stopped: (source, message) => {
          this.problems[source] = message;
          this.ports.changed();
        },
      });
  }
  /** Every change of one of Viewer's runs. */
  work(run: WorkSummary): void {
    const previous = this.runs.get(run.id);
    this.runs.delete(run.id);
    this.runs.set(run.id, run.state);
    for (const id of this.runs.keys()) {
      if (this.runs.size <= 64) break;
      this.runs.delete(id);
    }
    const notice = workNotice(previous, run);
    if (notice) this.deliver(notice);
  }
  /** A session report that was accepted, with the status the session had before it. */
  reported(session: AgentSessionSummary, previous?: AgentSession['status']): void {
    const notice = reportNotice(previous, session);
    if (notice) this.deliver(notice);
  }
  private deliver(notice: AgentNotice, sample = false): void {
    const settings = this.ports.settings();
    const { show, speak } = this.ports;
    if (this.closed || !settings?.agents || !show) return;
    if (!sample) {
      if (this.told.includes(notice.key)) return;
      this.told.push(notice.key);
      if (this.told.length > 200) this.told.shift();
    }
    const text = noticeText(notice);
    const spoken = settings.spoken && !!speak && !this.ports.recording?.();
    if (this.failure) {
      this.failure = undefined;
      this.ports.changed();
    }
    show(
      text,
      // the spoken line stands in for the notification's sound
      spoken,
      () => {
        if (!sample && !this.closed) this.ports.open(notice);
      },
      () => {
        this.failure =
          'macOS did not show the notification. Allow notifications for Viewer in System Settings → Notifications.';
        this.ports.changed();
      },
    );
    if (spoken) speak(text.spoken);
  }
  private ready(): Promise<void> {
    return (this.loaded ??= this.store.load().then(
      (value) => {
        this.approved = value?.watch ?? [];
      },
      () => {
        this.approved = [];
      },
    ));
  }
  private async approve(watch: WatchedSource[]): Promise<void> {
    await this.store.save({ watch });
    this.approved = watch;
  }
  private state(): NoticeState {
    return {
      notifications: !!this.ports.show,
      speech: !!this.ports.speak,
      watchable: this.watch ? [...watchedSources] : [],
      watching: [...this.approved],
      problems: { ...this.problems },
      ...(this.failure ? { failure: this.failure } : {}),
    };
  }
  /** Conversations are read only while notices are on and the person approved their client. */
  configure(): Promise<void> {
    const work = this.configuring.then(async () => {
      await this.ready();
      const watch = this.watch;
      if (!watch || this.closed) return;
      const wanted = this.ports.settings()?.agents && this.ports.show ? this.approved : [];
      for (const source of watch.watching()) if (!wanted.includes(source)) watch.stop(source);
      for (const source of wanted) {
        if (watch.watching().includes(source)) continue;
        try {
          await watch.start(source);
          delete this.problems[source];
        } catch (error) {
          this.problems[source] = errorMessage(error);
        }
      }
    });
    this.configuring = work.catch(() => {});
    return work;
  }
  async request(raw: NoticeRequest, owner: number): Promise<NoticeState> {
    const person = () => {
      if (this.closed || !this.ports.person(owner))
        throw new Error('Only the person can change notifications, in Settings → Agents.');
    };
    person();
    const request = noticeRequestSchema.parse(raw);
    await this.ready();
    person();
    if (request.kind === 'test') {
      if (!this.ports.settings()?.agents) throw new Error('Turn on notifications first.');
      if (!this.ports.show) throw new Error('This version of Viewer shows no notifications.');
      this.deliver(sampleNotice, true);
      return this.state();
    }
    if (request.kind === 'watch') {
      if (!this.watch) throw new Error('This version of Viewer cannot read these conversations.');
      if (!this.approved.includes(request.source)) {
        if (!(await this.ports.confirm(owner, request.source))) return this.state();
        person();
        if (!this.approved.includes(request.source))
          await this.approve([...this.approved, request.source]);
      }
    } else if (request.kind === 'unwatch') {
      delete this.problems[request.source];
      if (this.approved.includes(request.source))
        await this.approve(this.approved.filter((source) => source !== request.source));
    }
    await this.configure();
    return this.state();
  }
  async close(): Promise<void> {
    this.closed = true;
    this.watch?.close();
    await this.configuring;
  }
}
