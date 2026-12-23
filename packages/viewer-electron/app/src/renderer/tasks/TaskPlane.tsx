/* THESIS: Keep one task's checkout, evidence and tools together after views close.
 * OWN-WORLD: Existing neutral Plurid Operate tool plane, flat rows, system type.
 * STORY: Name the task, link tools, inspect actual outcomes, reopen and arrange.
 * First viewport: Checkout identity, compact actions, durable tool rows and status.
 * FORM: Existing plane/dialog primitives; task-areas-v1, no new visual world.
 * FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance */
import { tr, trMessage } from '@/domain/language/text';
import { sessionState } from '@/renderer/chat/session-state';
import { useEffect, useMemo, useState } from 'react';
import type { Pane, TaskPane as Record } from '@/domain/contracts';
import type { LocalServer } from '@/domain/previews/web';
import type { ReceiptSummary } from '@/domain/automation/receipts';
import { taskReference, taskReferenceKey, taskPaneTitle } from '@/domain/workspaces/tasks';
import type { TaskReference } from '@/domain/workspaces/tasks';
import { errorText } from '@/renderer/ui/error-text';
import { activeWorkspace, useViewer } from '@/renderer/state/store';
import { useWorkspace } from '@/renderer/workspace/context';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { PathLabel } from '@/renderer/ui/PathLabel';
import { Empty, PathField } from '@/renderer/ui/primitives';
import { renameTaskArea } from './state';
import { receiptOutcome } from './ReceiptPlane';
import './tasks.css';
import { SessionsDialog } from '@/renderer/chat/SessionsDialog';
import type { AgentSessionSummary } from '@/domain/agents/sessions';
import { statusLabel } from '@/renderer/ui/status-labels';
import { fullDate, fullTime } from '@/renderer/ui/dates';

/** What a task's tool is, in words: never the stored kind, such as `git-changes`. */
const referenceKinds: Readonly<{ [Kind in TaskReference['kind']]: string }> = {
  folder: tr('Folder'),
  preview: tr('Preview'),
  note: tr('Note'),
  chat: tr('Conversation'),
  terminal: tr('Terminal'),
  'git-changes': tr('Git changes'),
  diff: tr('Diff'),
  browser: tr('Browser'),
  server: tr('Local server'),
  receipt: tr('Command receipt'),
};
/** A plane offered for attaching, by what it shows. */
const paneKinds: Readonly<{ [Type in Pane['type']]: string }> = {
  folder: tr('Folder'),
  preview: tr('Preview'),
  scratch: tr('Scratch'),
  note: tr('Note'),
  check: tr('Check'),
  search: tr('Search'),
  terminal: tr('Terminal'),
  collection: tr('Collection'),
  diff: tr('Diff'),
  'git-changes': tr('Git changes'),
  canvas: tr('Canvas'),
  tools: tr('Tool library'),
  chat: tr('Conversation'),
  browser: tr('Browser'),
  media: tr('Media'),
  layout: tr('Layout'),
  server: tr('Local server'),
  journal: tr('Journal'),
  overview: tr('Overview'),
  help: tr('Help'),
  transcript: tr('Live transcript'),
  codes: tr('Codes'),
  task: tr('Task'),
  receipt: tr('Command receipt'),
};
const toolNames = {
  folder: tr('Folder'),
  note: tr('Note'),
  checklist: tr('Checklist'),
  terminal: tr('Terminal'),
  chat: tr('Chat'),
  'git-changes': tr('Changes'),
  server: tr('Server'),
  browser: tr('Browser'),
} as const;
export default function TaskPlane({ pane, active }: { pane: Record; active: boolean }) {
  const space = useViewer(activeWorkspace),
    workspace = useWorkspace();
  const area = space.taskAreas?.find((area) => area.id === pane.areaID);
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [attaching, setAttaching] = useState(false),
    [selected, setSelected] = useState(''),
    [browser, setBrowser] = useState(false),
    [url, setURL] = useState('');
  const [conversations, setConversations] = useState(false);
  const [sessions, setSessions] = useState<AgentSessionSummary[]>([]);
  const sessionDirectory = area?.checkout.path;
  useEffect(() => {
    if (!active || !sessionDirectory) return;
    let live = true;
    const read = async () => {
      try {
        const result = await window.viewer.agentSessions({
          kind: 'list',
          directory: sessionDirectory,
        });
        if (live && result.kind === 'list') setSessions(result.sessions);
      } catch {
        /* A failed listing leaves saved links available to open. */
      }
    };
    void read();
    const stop = window.viewer.onEvent((event) => {
      if (event.type === 'agent-session') void read();
    });
    return () => {
      live = false;
      stop();
    };
  }, [active, sessionDirectory]);
  const [receipts, setReceipts] = useState<{ [id: string]: ReceiptSummary }>({}),
    [servers, setServers] = useState<LocalServer[]>([]);
  const receiptKey =
    area?.members
      .flatMap((member) =>
        member.reference.kind === 'receipt' ? [member.reference.receiptID] : [],
      )
      .join(',') ?? '';
  useEffect(() => {
    if (!active) return;
    let live = true;
    const ids = new Set(receiptKey.split(',').filter(Boolean));
    const read = async (id: string) => {
      try {
        const result = await window.viewer.receipts({ kind: 'summary', id });
        if (live && result.kind === 'summary')
          setReceipts((values) => ({ ...values, [id]: result.receipt }));
      } catch {
        /* The row stays explicitly unavailable until it is opened. */
      }
    };
    void Promise.allSettled([...ids].map(read));
    void window.viewer
      .localServers()
      .then((values) => {
        if (live) setServers(values);
      })
      .catch(() => {});
    const stop = window.viewer.onEvent((event) => {
      if (event.type === 'receipt-changed' && ids.has(event.id)) void read(event.id);
      if (event.type === 'local-servers' && live) setServers(event.servers);
    });
    return () => {
      live = false;
      stop();
    };
  }, [active, receiptKey]);
  const attachable = useMemo(
    () => space.panes.filter((value) => !!taskReference(value)),
    [space.panes],
  );
  const run = async (work: () => unknown | Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (value) {
      setError(errorText(value));
    } finally {
      setBusy(false);
    }
  };
  if (!area)
    return (
      <Empty
        title={tr('This task area is gone')}
        detail={tr('Open Tasks… to choose a saved task area.')}
      />
    );
  return (
    <div className="task-plane">
      <header className="task-area-summary">
        <input
          key={area.name}
          aria-label={tr('Task name')}
          defaultValue={area.name}
          maxLength={100}
          onBlur={(event) => {
            try {
              renameTaskArea(area.id, event.target.value);
            } catch (value) {
              event.target.value = area.name;
              setError(errorText(value));
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
            if (event.key === 'Escape') {
              event.currentTarget.value = area.name;
              event.currentTarget.blur();
            }
          }}
        />
        <PathField className="task-checkout-path" path={area.checkout.path} />
        <p className="muted">
          {area.checkout.branch ?? tr('Folder task')}
          {area.checkout.commit ? ' · ' + area.checkout.commit.slice(0, 12) : ''}{' '}
          {tr('· checked {value}', { value: fullDate(area.checkout.observed) })}
        </p>
        <div className="task-actions">
          <button
            disabled={busy}
            onClick={() => void run(() => workspace.refreshTaskArea(area.id))}
          >
            {tr('Refresh Checkout')}
          </button>
          <button disabled={busy} onClick={() => workspace.arrangeTaskArea(area.id)}>
            {tr('Arrange Open Tools')}
          </button>
          <button disabled={busy} onClick={() => void run(() => workspace.runTaskCommand(area.id))}>
            {tr('Run Command…')}
          </button>
          <button disabled={busy} onClick={() => setAttaching((value) => !value)}>
            {tr('Attach Open Plane…')}
          </button>
          <button disabled={busy} onClick={() => setConversations(true)}>
            {tr('Attach Conversation…')}
          </button>
        </div>
      </header>
      {error && (
        <p className="inline-warning" role="alert">
          {trMessage(error)}
        </p>
      )}
      <div className="task-body">
        <div className="task-add-tools" role="group" aria-label={tr('Add task tool')}>
          {Object.entries(toolNames).map(([kind, label]) => (
            <button
              key={kind}
              disabled={busy}
              onClick={() =>
                kind === 'browser'
                  ? setBrowser((value) => !value)
                  : void run(() => workspace.addTaskTool(area.id, kind as keyof typeof toolNames))
              }
            >
              + {label}
            </button>
          ))}
        </div>
        {browser && (
          <form
            className="task-attach-form"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                await workspace.addTaskTool(area.id, 'browser', url);
                setBrowser(false);
              });
            }}
          >
            <label>
              {tr('Web address')}
              <input
                aria-label={tr('Task browser address')}
                value={url}
                placeholder={tr('https://example.com')}
                onChange={(event) => setURL(event.target.value)}
                maxLength={8192}
              />
            </label>
            <button className="primary" disabled={busy || !url.trim()}>
              {tr('Open Browser')}
            </button>
          </form>
        )}
        {attaching && (
          <form
            className="task-attach-form"
            onSubmit={(event) => {
              event.preventDefault();
              void run(() => {
                workspace.attachTaskPlane(area.id, selected || attachable[0]!.id);
                setAttaching(false);
              });
            }}
          >
            <ChoiceButton
              label={tr('Open plane to attach')}
              value={selected || attachable[0]?.id || ''}
              choices={attachable.map((value) => ({
                value: value.id,
                label: tr(taskPaneTitle(value)) + ' · ' + paneKinds[value.type],
              }))}
              onChoose={setSelected}
            />
            <button disabled={busy || !attachable.length}>{tr('Attach')}</button>
          </form>
        )}
        <div className="task-tool-list" role="list" aria-label={tr('Task tools')}>
          {area.members.map((member) => {
            const ref = member.reference,
              key = taskReferenceKey(ref),
              live = space.panes.find(
                (value) =>
                  member.views.includes(value.id) &&
                  taskReference(value) &&
                  taskReferenceKey(taskReference(value)!) === key,
              ),
              receipt = ref.kind === 'receipt' ? receipts[ref.receiptID] : undefined,
              server =
                ref.kind === 'server'
                  ? servers.find((server) =>
                      ref.runtimeID ? server.paneID === ref.runtimeID : server.root === ref.path,
                    )
                  : undefined;
            const state =
              ref.kind === 'chat' && ref.externalSessionID
                ? (() => {
                    const session = sessions.find(
                      (session) => session.id === ref.externalSessionID,
                    );
                    return session
                      ? `${sessionState(session)} · ${fullTime(session.updated)}`
                      : tr('Open to see its last report');
                  })()
                : ref.kind === 'receipt'
                  ? receipt
                    ? receiptOutcome(receipt)
                    : tr('Open to see the receipt')
                  : ref.kind === 'server'
                    ? server
                      ? statusLabel(server.state)
                      : tr('Open to see the server')
                    : live
                      ? tr('Plane open')
                      : tr('Plane closed');
            return (
              <section className="task-tool-row" role="listitem" key={member.id}>
                <div>
                  <strong>{live && live.type === 'note' ? live.title : member.title}</strong>
                  <small>
                    {ref.kind === 'browser' ? (
                      live?.type === 'browser' ? (
                        live.url
                      ) : (
                        ref.url
                      )
                    ) : (
                      <PathLabel path={ref.path} />
                    )}
                  </small>
                  <span className="task-tool-kind">
                    {referenceKinds[ref.kind]} · {state}
                  </span>
                </div>
                <button
                  aria-label={`${live ? tr('Show') : tr('Open')} ${live?.type === 'note' ? live.title : member.title}`}
                  disabled={busy}
                  onClick={() => void run(() => workspace.openTaskMember(area.id, member.id))}
                >
                  {live ? tr('Show') : tr('Open')}
                </button>
              </section>
            );
          })}
        </div>
      </div>
      {conversations && <SessionsDialog area={area} onClose={() => setConversations(false)} />}
    </div>
  );
}
