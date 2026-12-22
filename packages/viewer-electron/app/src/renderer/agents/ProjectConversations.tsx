import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useRef, useState } from 'react';
import { projectChoices } from '@/domain/agents/named-projects';
import type { WorkPlan } from '@/domain/agents/delegation';
import { errorText } from '@/renderer/ui/error-text';
import { pathText } from '@/domain/files/path-label';
import { plural } from '@/domain/plural';
import { briefLimit, collectBrief } from '@/renderer/chat/session-brief';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { PathLabel, useHome } from '@/renderer/ui/PathLabel';

export function ProjectConversations({
  names,
  evidence,
  reading,
  setReading,
  include,
}: {
  names: string[];
  evidence: WorkPlan['evidence'];
  reading: boolean;
  setReading(reading: boolean): void;
  include(items: WorkPlan['evidence']): void;
}) {
  const [choices, setChoices] = useState<ReturnType<typeof projectChoices>>();
  const [picks, setPicks] = useState(new Map<string, string>());
  const [problem, setProblem] = useState('');
  const home = useHome();
  const action = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (choices) action.current?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
  }, [choices]);
  const operation = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      operation.current?.abort();
      setReading(false);
    },
    [setReading],
  );

  const selected = (choices ?? []).flatMap(({ name, matches }) =>
    matches.filter(
      (item) =>
        item.id === picks.get(name) && !evidence.some((entry) => entry.session?.id === item.id),
    ),
  );
  const remaining = 64000 - evidence.reduce((size, entry) => size + entry.text.length, 0);
  const full = selected.length + evidence.length > briefLimit || remaining < selected.length * 1500;
  const read = async () => {
    operation.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    operation.current = controller;
    setProblem('');
    setReading(true);
    try {
      if (!choices) {
        const response = await window.viewer.agentSessions({ kind: 'list' });
        if (signal.aborted || response.kind !== 'list') return;
        const found = projectChoices(names, response.sessions);
        setChoices(found);
        setPicks(
          new Map(
            found.map(({ name, matches }) => [name, matches.length === 1 ? matches[0]!.id : '']),
          ),
        );
      } else {
        const items = await collectBrief(selected, signal, remaining);
        if (!signal.aborted) {
          include(items);
          setChoices(undefined);
        }
      }
    } catch (error) {
      if (!signal.aborted) setProblem(errorText(error));
    } finally {
      if (!signal.aborted) setReading(false);
    }
  };
  return (
    <section className="work-projects">
      {choices && (
        <>
          <p>
            {tr(
              'Choose the latest conversation from each matching project. Check the excerpts before sending.',
            )}
          </p>
          {choices.map(({ name, matches }) => {
            const id = picks.get(name);
            const chosen = matches.find((item) => item.id === id);
            return (
              <div className="work-project" key={name}>
                {matches.length ? (
                  <label>
                    {name}
                    <ChoiceButton
                      label={tr('Project {name}', { name })}
                      disabled={reading}
                      value={id ?? ''}
                      choices={[
                        {
                          value: '',
                          label: matches.length > 1 ? tr('Choose a folder') : tr('Skip project'),
                        },
                        ...matches.map((item) => ({
                          value: item.id,
                          label: item.title,
                          detail: item.clientName + ' · ' + pathText(item.directory, home),
                        })),
                      ]}
                      onChoose={(value) => setPicks(new Map(picks).set(name, value))}
                    />
                  </label>
                ) : (
                  <p>
                    {tr(
                      '{name} · No matching conversations. Connect local history in Agent Sessions.',
                      { name },
                    )}
                  </p>
                )}
                {chosen && (
                  <small>
                    {chosen.clientName} · <PathLabel path={chosen.directory} />
                    {evidence.some((entry) => entry.session?.id === id) &&
                      tr(' · Already included')}
                  </small>
                )}
              </div>
            );
          })}
          {full && (
            <p className="work-warning">
              {tr('Choose fewer conversations or shorten the existing evidence.')}
            </p>
          )}
        </>
      )}
      <div ref={action} className="work-actions">
        <button
          disabled={reading || (!!choices && (full || !selected.length))}
          onClick={() => void read()}
        >
          {reading
            ? tr('Reading…')
            : choices
              ? tr('Add {count}', { count: plural(selected.length, 'Excerpt') })
              : tr('Find Project Conversations…')}
        </button>
        {(choices || reading) && (
          <button
            onClick={() => {
              operation.current?.abort();
              setReading(false);
              setChoices(undefined);
              setProblem('');
            }}
          >
            {tr('Cancel')}
          </button>
        )}
      </div>
      {problem && (
        <p role="alert" className="work-warning">
          {trMessage(problem)}
        </p>
      )}
    </section>
  );
}
