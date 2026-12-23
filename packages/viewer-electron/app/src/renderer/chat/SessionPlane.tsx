import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useRef, useState } from 'react';
import type { ChatPane } from '@/domain/contracts';
import type { AgentSession } from '@/domain/agents/sessions';
import { errorText } from '@/renderer/ui/error-text';
import { sourceVersion } from '@/domain/files/inspection';
import { activeWorkspace } from '@/renderer/state/store';
import { useWorkspace } from '@/renderer/workspace/context';
import { CopyButton, Empty, Loading, PathField } from '@/renderer/ui/primitives';
import { useSeen, useSeenTracker } from './seen-tracker';
import { sessionState } from './session-state';
import { WorkDialog } from '@/renderer/agents/WorkDialog';
import { BriefDialog } from './BriefDialog';
import './chat.css';

import { handoff } from './session-brief';
import { fullDate } from '@/renderer/ui/dates';

export default function SessionPlane({ pane }: { pane: ChatPane }) {
  const workspace = useWorkspace();
  const [review, setReview] = useState(false);
  const [brief, setBrief] = useState('');
  const [session, setSession] = useState<AgentSession>();
  const [error, setError] = useState('');
  const status = useRef<HTMLParagraphElement>(null);
  useSeen(useSeenTracker(), status, session?.id, session?.updated);
  useEffect(() => {
    let live = true;
    let generation = 0;
    const read = async () => {
      const current = ++generation;
      try {
        const reply = await window.viewer.agentSessions({
          kind: 'read',
          id: pane.externalSessionID!,
        });
        if (live && current === generation && reply.kind === 'session') {
          setSession((previous) =>
            previous &&
            previous.id === reply.session.id &&
            previous.sequence > reply.session.sequence
              ? previous
              : reply.session,
          );
          setError('');
        }
      } catch (error) {
        if (live && current === generation) {
          setError(errorText(error));
          setSession(undefined);
        }
      }
    };
    void read();
    const stop = window.viewer.onEvent((event) => {
      if (
        event.type === 'agent-session' &&
        (event.id === pane.externalSessionID || event.id === 'history')
      ) {
        if (event.id === 'history') {
          setBrief('');
          setSession((previous) => (previous?.history ? undefined : previous));
        }
        void read();
      }
    });
    return () => {
      live = false;
      stop();
    };
  }, [pane.externalSessionID]);
  if (!session)
    return error ? (
      <Empty title={tr('Can’t open this agent session')} detail={error} />
    ) : (
      <Loading label={tr('Opening agent session…')} />
    );
  return (
    <section className="chat-plane" aria-label={tr('Agent session')}>
      <header className="chat-toolbar">
        <strong className="session-title" title={session.title}>
          {session.title}
        </strong>
        <span>{session.clientName}</span>
        {session.work && <button onClick={() => setReview(true)}>{tr('View Run…')}</button>}
        {session.history && (
          <CopyButton copy={{ text: session.externalID }} label={tr('Copy Session ID')} />
        )}
        {!!session.entries.length && (
          <button onClick={() => setBrief(handoff(session))}>{tr('Prepare Handoff…')}</button>
        )}
      </header>
      {review && session.work && (
        <WorkDialog
          directory={session.directory}
          runID={session.id}
          onClose={() => setReview(false)}
        />
      )}
      {!!brief && (
        <BriefDialog initial={brief} directory={session.directory} onClose={() => setBrief('')} />
      )}

      <div className="chat-context">
        <PathField path={session.directory} />
      </div>
      <p className="session-reported-status" role="status" ref={status}>
        {sessionState(session)} · {fullDate(session.updated)}
        {session.work
          ? ''
          : session.history
            ? session.partial
              ? tr(' · Latest messages only')
              : ''
            : tr(' · report {sequence}', { sequence: session.sequence })}
      </p>
      {error && (
        <p className="chat-error" role="alert">
          {trMessage(error)}
        </p>
      )}
      <div className="chat-transcript" role="log" aria-label={tr('Agent transcript')} tabIndex={0}>
        {session.entries.map((entry) => (
          <article className="chat-message" data-role={entry.role} key={entry.id}>
            <strong>
              {entry.role === 'user'
                ? tr('You')
                : entry.role === 'tool'
                  ? tr('Tool report')
                  : session.clientName}
            </strong>
            <p>{entry.text}</p>
            {!!entry.links?.length && (
              <div className="session-links">
                {entry.links.map((link, index) => (
                  <button
                    key={index}
                    onClick={() => {
                      const owner = activeWorkspace().id;
                      setError('');
                      void (async () => {
                        if (link.kind === 'git-diff')
                          await workspace.openGitDiff(link.path, pane.id);
                        else {
                          const file = await window.viewer.stat(link.path);
                          if (
                            activeWorkspace().id !== owner ||
                            !activeWorkspace().panes.some((value) => value.id === pane.id)
                          )
                            throw new Error(
                              tr(
                                'This session’s workspace changed. Open the file again from its link.',
                              ),
                            );
                          await workspace.open(file, pane.id, {
                            activate: true,
                            ...(link.line && !file.directory
                              ? {
                                  evidence: {
                                    path: file.path,
                                    version: sourceVersion(file),
                                    anchor: { kind: 'text', line: link.line, start: 0, end: 0 },
                                    quote: '',
                                  },
                                }
                              : {}),
                          });
                        }
                      })().catch((value) => setError(errorText(value)));
                    }}
                  >
                    {tr(link.kind === 'git-diff' ? 'Show Changes to “{name}”' : 'Open “{name}”', {
                      name: link.path.split('/').at(-1) + (link.line ? ':' + link.line : ''),
                    })}
                  </button>
                ))}
              </div>
            )}
          </article>
        ))}
        {!session.entries.length && (
          <Empty
            title={session.history ? tr('No messages in this excerpt') : tr('No messages reported')}
            detail={
              session.history
                ? tr('Open the original conversation for its full history.')
                : tr('The agent reported its status only.')
            }
          />
        )}
      </div>
      <footer className="session-retention">
        {session.work
          ? session.workSaved
            ? tr('Saved locally. View Run shows the approved brief and results.')
            : tr('In memory. Copy the results before quitting.')
          : session.history
            ? tr('Local history. Refresh from Agent Sessions to see changes.')
            : tr('Reports from the agent. Opening this never starts or resumes it.')}
      </footer>
    </section>
  );
}
