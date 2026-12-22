import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useRef, useState } from 'react';
import {
  activeWork,
  type WorkRecord,
  type WorkRequest,
  type WorkStatus,
} from '@/domain/agents/delegation';
import { errorText } from '@/renderer/ui/error-text';
import { Dialog, Loading } from '@/renderer/ui/primitives';
import { RecoverWork } from './RecoverWork';
import { WorkEditor, type WorkDraft } from './WorkEditor';
import { WorkList } from './WorkList';
import { WorkResults } from './WorkResults';
import './work.css';

export type WorkOptions = WorkDraft & { runs?: boolean; runID?: string };
export function WorkDialog({ onClose, ...initial }: WorkOptions & { onClose(): void }) {
  const [draft, setDraft] = useState<WorkDraft>(initial);
  const [view, setView] = useState<'new' | 'runs' | 'result'>(
    initial.runID ? 'result' : initial.runs ? 'runs' : 'new',
  );
  const [id, setID] = useState(initial.runID);
  const [run, setRun] = useState<WorkRecord>();
  const [status, setStatus] = useState<WorkStatus>();
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const serial = useRef(0);
  const directory = draft.directory;
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      const generation = ++serial.current;
      try {
        const reply = await window.viewer.agentWork(
          view === 'result' && id
            ? { kind: 'read', id }
            : { kind: 'status', directory: directory || undefined },
        );
        if (!alive || generation !== serial.current) return;
        if (reply.kind === 'run') setRun(reply.run);
        if (reply.kind === 'status') setStatus(reply);
      } catch (error) {
        if (alive && generation === serial.current) setProblem(errorText(error));
      }
    };
    void refresh();
    const off = window.viewer.onEvent((event) => {
      if (
        (event.type === 'agent-work' && (event.id === id || view === 'runs')) ||
        (event.type === 'settings' && view === 'new')
      )
        void refresh();
    });
    const settings = () => {
      if (view === 'new') void refresh();
    };
    window.addEventListener('focus', settings);
    return () => {
      alive = false;
      off();
      window.removeEventListener('focus', settings);
    };
  }, [id, view, directory]);
  const open = (runID: string) => {
    setRun(undefined);
    setID(runID);
    setView('result');
    setNotice('');
    setProblem('');
  };
  const next = (update?: WorkDraft) => {
    if (update || draft.recovery) {
      setDraft(update ?? { directory });
      setStatus(undefined);
      setVersion((n) => n + 1);
    }
    setView('new');
    setNotice('');
    setProblem('');
  };
  const list = () => {
    setView('runs');
    setID(undefined);
    setNotice('');
    setProblem('');
  };
  const submit = async (request: WorkRequest) => {
    if (busy && request.kind !== 'stop') return;
    setBusy(true);
    setProblem('');
    setNotice('');
    try {
      const reply = await window.viewer.agentWork(request);
      if (reply.kind === 'status') {
        if (request.kind === 'defaults' && !request.directory && directory) {
          setStatus((current) =>
            current ? { ...current, global: reply.global, revision: reply.revision } : reply,
          );
        } else setStatus(reply);
        setNotice(request.kind === 'remember' ? tr('Project notes saved.') : tr('Defaults saved.'));
      } else if (reply.kind === 'run') {
        setRun(reply.run);
        setID(reply.run.id);
        setView('result');
      } else if (reply.kind === 'cancelled') setNotice(tr('Nothing was sent.'));
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  const running = status?.runs.some((item) => activeWork(item.state));
  return (
    <Dialog
      wide
      className="work-dialog"
      title={
        view === 'new'
          ? draft.recovery
            ? tr('Retry Unfinished')
            : tr('Delegate Work')
          : view === 'runs'
            ? tr('Agent Runs')
            : tr('Agent Run')
      }
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      {problem && (
        <div className="work-message work-warning" role="alert">
          {trMessage(problem)}
        </div>
      )}
      {notice && (
        <div className="work-message" role="status">
          {trMessage(notice)}
        </div>
      )}
      {!problem && ((view === 'result' && !run) || (view !== 'result' && !status)) && (
        <Loading label={tr('Reading assignments…')} />
      )}
      {status && (
        <div className="work-compose" hidden={view !== 'new'}>
          {draft.recovery ? (
            <RecoverWork
              key={version}
              run={draft.recovery}
              status={status}
              busy={busy}
              submit={submit}
              showRuns={list}
            />
          ) : (
            <WorkEditor
              key={version}
              status={status}
              draft={draft}
              busy={busy}
              submit={submit}
              showRuns={list}
            />
          )}
        </div>
      )}
      {view === 'runs' && status && (
        <>
          <div className="work-scroll">
            <WorkList runs={status.runs} open={open} submit={submit} busy={busy} />
          </div>
          <footer>
            {running && (
              <button className="danger" onClick={() => void submit({ kind: 'stop-all' })}>
                {tr('Stop All Runs')}
              </button>
            )}
            <button onClick={onClose}>{tr('Close')}</button>
            {directory && (
              <button className="primary" onClick={() => next()}>
                {tr('New Run…')}
              </button>
            )}
          </footer>
        </>
      )}
      {view === 'result' && run && (
        <WorkResults
          key={run.id + ':' + run.round}
          run={run}
          back={list}
          review={next}
          opened={onClose}
          submit={submit}
          busy={busy}
        />
      )}
    </Dialog>
  );
}
