import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useRef, useState } from 'react';
import { errorText } from '@/renderer/ui/error-text';
import type { AgentSessionSummary } from '@/domain/agents/sessions';
import type { WorkPlan } from '@/domain/agents/delegation';
import { plural } from '@/domain/plural';
import { pathText } from '@/domain/files/path-label';
import { useHome } from '@/renderer/ui/PathLabel';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { WorkDialog } from '@/renderer/agents/WorkDialog';
import { briefLimit, catchUpGoal, collectBrief, projectLabel } from './session-brief';

export function useSessionSelection(
  sessions: AgentSessionSummary[],
  groups: AgentSessionSummary[][],
) {
  const home = useHome();
  const [picked, setPicked] = useState<string[]>();
  const [directory, setDirectory] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ directory: string; evidence: WorkPlan['evidence'] }>();
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => operation.current?.abort(), []);

  const available = new Map(
    sessions.filter((item) => item.directory).map((item) => [item.id, item]),
  );
  const selected = (picked ?? []).flatMap((id) => available.get(id) ?? []);
  const projects = [...new Set(selected.map((item) => item.directory))];
  const visible = new Set(groups.flatMap((rows) => rows.map((item) => item.id)));
  const hidden = selected.filter((item) => !visible.has(item.id)).length;
  const project = projects.includes(directory) ? directory : projects[0];
  const start = () => {
    const latest = groups.flatMap((rows) => {
      if (!rows[0]?.directory) return [];
      return rows.reduce((a, b) => (a.updated >= b.updated ? a : b)).id;
    });
    setPicked(latest.slice(0, briefLimit));
    setDirectory('');
    setProblem('');
  };
  const cancel = () => {
    operation.current?.abort();
    setBusy(false);
    setProblem('');
    setPicked(undefined);
  };
  const review = async () => {
    if (busy || !project) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setProblem('');
    try {
      const evidence = await collectBrief(selected, controller.signal);
      if (!controller.signal.aborted) setDraft({ directory: project, evidence });
    } catch (error) {
      if (!controller.signal.aborted) setProblem(errorText(error));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const toggle = (id: string) => {
    const ids = selected.map((item) => item.id);
    if (ids.includes(id)) setPicked(ids.filter((item) => item !== id));
    else if (ids.length < briefLimit) setPicked([...ids, id]);
  };
  const action = picked ? (
    <div className="session-selection">
      <small>
        {tr(
          'Choose up to {briefLimit} conversations. Start with the latest conversation from each of the first {briefLimit} matching projects.',
          { briefLimit },
        )}
      </small>
      {hidden > 0 && (
        <div className="session-search">
          <small>{tr('{count} outside this list', { count: plural(hidden, 'selection') })}</small>
          <button disabled={busy} onClick={() => setPicked(picked.filter((id) => visible.has(id)))}>
            {tr('Keep Visible Only')}
          </button>
        </div>
      )}
      <div className="session-search">
        <span role="status">
          {busy ? tr('Reading excerpts…') : plural(selected.length, 'selected conversation')}
        </span>
        {project && projects.length > 1 && (
          <label className="session-project-choice" title={project}>
            {tr('Run in')}
            <ChoiceButton
              label={tr('Project for this run')}
              value={project}
              disabled={busy}
              choices={projects.map((path) => ({
                value: path,
                label: projectLabel(path, projects),
                detail: pathText(path, home),
              }))}
              onChoose={setDirectory}
            />
          </label>
        )}
        {!!selected.length && (
          <button disabled={busy} onClick={() => setPicked([])}>
            {tr('Clear')}
          </button>
        )}
        <button onClick={cancel}>{tr('Cancel')}</button>
        <button
          className="primary"
          disabled={!selected.length || busy}
          onClick={() => void review()}
        >
          {tr('Review Brief…')}
        </button>
      </div>
      {problem && (
        <p role="alert" className="chat-error">
          {trMessage(problem)}
        </p>
      )}
      {draft && (
        <WorkDialog
          {...draft}
          goal={catchUpGoal}
          notice={tr(
            'Review these excerpts for private details. Tool output is omitted. Each assignment receives the shared goal.',
          )}
          onClose={() => setDraft(undefined)}
        />
      )}
    </div>
  ) : null;
  return { action, start, picked, toggle, busy, count: selected.length };
}
