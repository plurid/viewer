import { z } from 'zod';
import { baseName } from '@/domain/workspaces/planes';
import type { WorkState, WorkSummary } from './delegation';
import { historyNames } from './sessions';
import type { AgentSession, AgentSessionSummary } from './sessions';

/** What happened: a turn or run ended, a batch ended while the run waits for more, the agent
 * waits for the person, it failed, or it reached a limit the person set. */
export type NoticeKind = 'finished' | 'batch' | 'waiting' | 'failed' | 'limit';

export interface AgentNotice {
  /** One per event: the same event is shown once however often it is reported. */
  key: string;
  kind: NoticeKind;
  /** Viewer for its own runs, else the client's name. */
  client: string;
  /** The project folder. */
  directory: string;
  /** The run's goal or the conversation's title: shown, never spoken. */
  title: string;
  /** One of Viewer's own runs: a click opens Agent Runs…, else Agent Sessions…. */
  work?: boolean;
}

/** Conversations Viewer can watch on this Mac. Antigravity keeps no transcript Viewer reads. */
export const watchedSources = ['codex', 'claude'] as const;
export type WatchedSource = (typeof watchedSources)[number];
export const watchedSourceSchema = z.enum(watchedSources);

export const noticeRequestSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('state') }),
  z.strictObject({ kind: z.literal('watch'), source: watchedSourceSchema }),
  z.strictObject({ kind: z.literal('unwatch'), source: watchedSourceSchema }),
  z.strictObject({ kind: z.literal('test') }),
]);
export type NoticeRequest = z.infer<typeof noticeRequestSchema>;

export interface NoticeState {
  /** This build can show a system notification. */
  notifications: boolean;
  /** This build can say a line in the system voice. */
  speech: boolean;
  /** The sources the person may let Viewer watch here. */
  watchable: WatchedSource[];
  /** The sources the person approved. They are read only while notifications are on. */
  watching: WatchedSource[];
  /** Why a watch stopped by itself. */
  problems: Partial<Record<WatchedSource, string>>;
  /** Why the last notification was not shown. */
  failure?: string;
}

/**
 * A run tells the person once it leaves `running`. What the person did themselves is no news:
 * Stop Now, Finish Batch on a waiting run, and closing the window.
 */
export function workNotice(
  previous: WorkState | undefined,
  run: WorkSummary,
): AgentNotice | undefined {
  // a run starts as running, before its first change is reported
  const before = previous ?? 'running';
  if (before === run.state) return;
  const kind: NoticeKind | undefined =
    run.state === 'limit'
      ? 'limit'
      : before !== 'running'
        ? undefined
        : run.state === 'completed'
          ? 'finished'
          : run.state === 'question'
            ? 'waiting'
            : run.state === 'failed'
              ? 'failed'
              : // a window watch starts in `watching`, before any batch
                run.state === 'watching' && run.round > 0
                ? 'batch'
                : undefined;
  if (!kind) return;
  return {
    key: ['work', run.id, run.state, run.round].join(':'),
    kind,
    client: 'Viewer',
    directory: run.directory,
    title: run.goal,
    work: true,
  };
}

/** A client's report tells the person when its status becomes waiting, done or failed. */
export function reportNotice(
  previous: AgentSession['status'] | undefined,
  session: AgentSessionSummary,
): AgentNotice | undefined {
  if (session.status === previous) return;
  const kind: NoticeKind | undefined =
    session.status === 'done'
      ? 'finished'
      : session.status === 'waiting'
        ? 'waiting'
        : session.status === 'failed'
          ? 'failed'
          : undefined;
  if (!kind) return;
  return {
    key: ['report', session.id, session.sequence].join(':'),
    kind,
    client: session.clientName,
    directory: session.directory,
    title: session.title,
  };
}

/** A turn that ended in a watched conversation. `at` is the time its last reply was written. */
export function turnNotice(
  source: WatchedSource,
  conversation: Pick<AgentSessionSummary, 'id' | 'directory' | 'title'>,
  at: number,
  failed = false,
): AgentNotice {
  return {
    key: ['turn', conversation.id, at].join(':'),
    kind: failed ? 'failed' : 'finished',
    client: historyNames[source],
    directory: conversation.directory,
    title: conversation.title,
  };
}

/** A question a watched conversation waits on. `call` is the client's ID of the call that asks. */
export function questionNotice(
  source: WatchedSource,
  conversation: Pick<AgentSessionSummary, 'id' | 'directory' | 'title'>,
  call: string,
): AgentNotice {
  return {
    key: ['question', conversation.id, call].join(':'),
    kind: 'waiting',
    client: historyNames[source],
    directory: conversation.directory,
    title: conversation.title,
  };
}

const headlines: Record<NoticeKind, string> = {
  finished: 'finished',
  batch: 'finished a batch',
  waiting: 'needs you',
  failed: 'failed',
  limit: 'stopped at a limit',
};

/**
 * Letters, digits and spaces only. A name can hold the speech synthesizer's own commands
 * (`[[rate 400]]`) or read as an option to the program that speaks; neither survives this.
 */
function speakable(text: string, fallback: string) {
  const plain = text
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .slice(0, 60)
    .trim();
  return plain || fallback;
}

function shortened(text: string, length: number) {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > length ? line.slice(0, length - 1).trimEnd() + '…' : line;
}

export interface NoticeText {
  title: string;
  subtitle: string;
  body: string;
  /** Viewer's own sentence: who, what happened and the project folder's name. The title, which
   * an agent or a conversation wrote, is never part of it. */
  spoken: string;
}

export function noticeText(notice: AgentNotice): NoticeText {
  const project = baseName(notice.directory);
  const headline = headlines[notice.kind];
  return {
    title: shortened(notice.client, 60) + ' ' + headline,
    subtitle: shortened(project, 80),
    body: shortened(notice.title, 160),
    spoken: `${speakable(notice.client, 'An agent')} ${headline} in ${speakable(project, 'a project')}.`,
  };
}

/** What Send Test Notification shows and says. */
export const sampleNotice: AgentNotice = {
  key: 'test',
  kind: 'finished',
  client: 'Viewer',
  directory: '/Sample project',
  title: 'This is how Viewer tells you an agent finished.',
};
