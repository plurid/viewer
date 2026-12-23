import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useRef, useState } from 'react';
import type {
  AgentSessionSummary,
  HistorySource,
  HistoryConnection,
} from '@/domain/agents/sessions';
import type { ChatSummary } from '@/domain/models/chat';
import type { TaskArea } from '@/domain/workspaces/tasks';
import { errorText } from '@/renderer/ui/error-text';
import { CopyButton, Dialog, Empty } from '@/renderer/ui/primitives';
import { PathLabel } from '@/renderer/ui/PathLabel';
import { useWorkspace } from '@/renderer/workspace/context';
import { attachTaskReference } from '@/renderer/tasks/state';
import { activeWorkspace } from '@/renderer/state/store';
import { ProjectSessions, HistoryControls } from './ProjectSessions';

export function SessionsDialog({
  area,
  directory,
  onClose,
}: {
  area?: TaskArea;
  directory?: string;
  onClose(): void;
}) {
  const workspace = useWorkspace();
  const [sessions, setSessions] = useState<AgentSessionSummary[]>([]);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const [connections, setConnections] = useState<HistoryConnection[]>();
  const [selectedID, setSelectedID] = useState('');
  const [historyVersion, setHistoryVersion] = useState(0);
  const [progress, setProgress] = useState('');
  const [refresh, setRefresh] = useState(0);
  // A mark stays until the dialog closes: seeing a row clears it only for the next look.
  const marks = useRef(new Map<string, number>());
  const checkout = area?.checkout.path ?? (all ? undefined : directory);
  const change = async (kind: 'connect' | 'disconnect' | 'refresh', source: HistorySource) => {
    setError('');
    setProgress(kind === 'disconnect' ? tr('Disconnecting…') : tr('Reading local history…'));
    setSelectedID('');
    try {
      await window.viewer.agentSessions({ kind, source });
      if (!area && kind === 'connect') setAll(true);
      setRefresh((n) => n + 1);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setProgress('');
    }
  };
  const details = async (session: AgentSessionSummary) => {
    setError('');
    if (session.directory) {
      void open(session.id, true, session.title, session.directory);
      return;
    }
    setBusy(true);
    try {
      const reply = await window.viewer.agentSessions({ kind: 'read', id: session.id });
      if (reply.kind === 'session') setSelectedID(reply.session.externalID);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  const includesChats = !!area;
  useEffect(() => {
    let live = true;
    let generation = 0;
    const read = async () => {
      const current = ++generation;
      try {
        const result = await window.viewer.agentSessions({
          kind: 'list',
          directory: checkout,
        });
        if (live && current === generation && result.kind === 'list') {
          const kept = marks.current;
          for (const { id, newSince } of result.sessions)
            if (newSince !== undefined && !kept.has(id)) kept.set(id, newSince);
          setSessions(
            result.sessions.map((session) =>
              kept.has(session.id) ? { ...session, newSince: kept.get(session.id) } : session,
            ),
          );
          setConnections(result.connections);
        }
        if (includesChats) {
          const result = await window.viewer.chat({ kind: 'list' });
          if (live && current === generation && Array.isArray(result)) setChats(result);
        }
      } catch (error) {
        if (live) setError(errorText(error));
      }
    };
    void read();
    const stop = window.viewer.onEvent((event) => {
      if (event.type === 'agent-session') {
        if (event.id === 'history') {
          setSelectedID('');
          setHistoryVersion((previous) => previous + 1);
        }
        void read();
      }
    });
    return () => {
      live = false;
      stop();
    };
  }, [checkout, includesChats, refresh]);
  const open = async (id: string, external: boolean, title: string, path: string) => {
    const owner = activeWorkspace().id;
    setBusy(true);
    setError('');
    try {
      let paneID: string;
      if (area) {
        attachTaskReference(
          area.id,
          {
            kind: 'chat',
            path,
            conversationID: id,
            ...(external ? { externalSessionID: id } : {}),
          },
          title,
        );
        const member = activeWorkspace()
          .taskAreas?.find((task) => task.id === area.id)
          ?.members.find(
            (member) =>
              member.reference.kind === 'chat' &&
              member.reference.conversationID === id &&
              !!member.reference.externalSessionID === external,
          );
        if (!member || activeWorkspace().id !== owner)
          throw new Error(tr('The task changed. Attach the conversation again.'));
        paneID = await workspace.openTaskMember(area.id, member.id);
      } else paneID = await workspace.openAgentSession(id);
      onClose();
      // Closing a modal restores its opener's focus. Frame the destination after
      // that restoration, so it cannot cancel the newly spawned plane's camera move.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (activeWorkspace().id === owner) workspace.focusPane(paneID, { activate: true });
        }),
      );
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title={area ? tr('Attach Conversation') : tr('Agent Sessions')} onClose={onClose} wide>
      <div className="session-library">
        {error && (
          <p className="chat-error" role="alert">
            {trMessage(error)}
          </p>
        )}
        {directory && !area && (
          <label className="session-scope">
            <input
              type="checkbox"
              checked={all}
              onChange={(event) => setAll(event.currentTarget.checked)}
            />
            {tr('All projects')}
          </label>
        )}
        {connections && !area && (
          <HistoryControls connections={connections} busy={busy || !!progress} change={change} />
        )}
        {progress && <p role="status">{progress}</p>}
        {selectedID && (
          <div className="session-summary">
            <strong>{tr('Antigravity conversation')}</strong>
            <small>{tr('Open this ID in Antigravity for the messages and project.')}</small>
            <code>{selectedID}</code>
            <CopyButton
              copy={{ text: selectedID }}
              label={tr('Copy Session ID')}
              appearance="text"
            />
          </div>
        )}
        {!sessions.length && !chats.length && !progress && (
          <Empty
            title={checkout ? tr('No sessions for this folder') : tr('No sessions yet')}
            detail={
              area
                ? tr('Connect an agent in Settings → Agents, or start a Viewer chat from the task.')
                : connections
                  ? tr('Connect Local History or let a named agent report a session.')
                  : tr('Connect an agent in Settings → Agents.')
            }
          />
        )}
        {!!sessions.length && (
          <ProjectSessions
            key={(checkout ?? 'all') + ':' + historyVersion}
            sessions={sessions}
            attach={!!area}
            busy={busy}
            open={details}
          />
        )}
        {!!chats.length && <h3>{tr('Viewer conversations')}</h3>}
        {chats.map((chat) => (
          <section className="task-tool-row" key={chat.id}>
            <div>
              <strong>{chat.title}</strong>
              <small>
                <PathLabel path={chat.path} />
              </small>
            </div>
            <button
              disabled={busy || !!chat.problem}
              onClick={() => void open(chat.id, false, chat.title, chat.path)}
            >
              {tr('Attach')}
            </button>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
