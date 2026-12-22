import { tr, trMessage } from '@/domain/language/text';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { useEffect, useState } from 'react';
import { watchSchema, type ObservationFrame, type WatchOptions } from '@/domain/agents/observation';
import type { WorkProvider } from '@/domain/agents/delegation';
import { errorText } from '@/renderer/ui/error-text';
import { NumberField } from '@/renderer/ui/NumberField';
import { DictationButton } from '@/renderer/speech/DictationButton';
import { RegionImage } from './RegionCrop';

export function WatchEditor({
  frame,
  directory,
  ocr,
  accessibility,
  busy,
  back,
  submit,
}: {
  frame: ObservationFrame;
  directory: string;
  ocr: boolean;
  accessibility: boolean;
  busy: boolean;
  back(): void;
  submit(options: WatchOptions): void;
}) {
  const [mode, setMode] = useState<WatchOptions['mode']>('change');
  const [sharing, setSharing] = useState<WatchOptions['sharing']>('local');
  const [contains, setContains] = useState('');
  const [goal, setGoal] = useState('');
  const [picture, setPicture] = useState(!ocr && !accessibility);
  const [provider, setProvider] = useState('');
  const [seconds, setSeconds] = useState(5);
  const [minutes, setMinutes] = useState(10);
  const [limit, setLimit] = useState(10);
  const [providers, setProviders] = useState<WorkProvider[]>();
  const [problem, setProblem] = useState('');
  const automatic = sharing === 'automatic';
  useEffect(() => {
    if (!automatic) return;
    let current = true;
    setProblem('');
    void window.viewer
      .agentWork({ kind: 'status', directory })
      .then((reply) => {
        if (current && reply.kind === 'status')
          setProviders(reply.providers.filter((p) => !p.unavailable));
      })
      .catch((error) => {
        if (current) setProblem(errorText(error));
      });
    return () => {
      current = false;
    };
  }, [automatic, directory]);
  const valid = watchSchema.safeParse({
    kind: 'watch',
    id: frame.id,
    area: frame.area,
    ocr,
    accessibility,
    mode,
    seconds,
    minutes,
    limit,
    sharing,
    contains: mode === 'text' ? contains : undefined,
    target: automatic ? { goal, picture, provider, directory } : undefined,
  });
  const available = providers?.filter((p) => !picture || p.images);
  const selected = available?.find((p) => p.id === provider);
  return (
    <>
      <div className="region-body">
        <fieldset disabled={busy}>
          <div className="region-source">
            <RegionImage picture={frame.picture} alt={tr('Region to watch')} />
            <div>
              <strong>{frame.name}</strong>
              <p>
                {tr(
                  '{width} × {height} px · Checks stop if this window changes identity, title or size.',
                  { width: frame.width, height: frame.height },
                )}
              </p>
            </div>
          </div>
          <div className="region-fields">
            <label>
              {tr('Capture')}
              <ChoiceButton
                label={tr('Capture')}
                value={mode}
                choices={[
                  { value: 'change', label: tr('When pixels change') },
                  ...(ocr ? [{ value: 'text', label: tr('When text appears') }] : []),
                  { value: 'interval', label: tr('Every interval') },
                ]}
                onChoose={(value) => setMode(value as WatchOptions['mode'])}
              />
            </label>
            <label>
              {tr('On a match')}
              <ChoiceButton
                label={tr('On a match')}
                value={sharing}
                choices={[
                  { value: 'local', label: tr('Keep on this Mac') },
                  { value: 'review', label: tr('Pause for review') },
                  { value: 'automatic', label: tr('Send to an agent') },
                ]}
                onChoose={(value) => {
                  if (value === 'automatic') setLimit(Math.min(limit, 10));
                  setSharing(value as WatchOptions['sharing']);
                }}
              />
            </label>
          </div>
          {mode === 'text' ? (
            <label>
              {tr('Look for')}
              <input
                type="text"
                placeholder={tr('Run complete')}
                maxLength={200}
                value={contains}
                onChange={(e) => setContains(e.target.value)}
              />
            </label>
          ) : (
            !ocr && (
              <p>{tr('To match a phrase, turn on Recognize text when selecting the region.')}</p>
            )
          )}
          <div className="region-fields">
            <label>
              {tr('Seconds between checks')}
              <NumberField value={seconds} min={2} max={300} onCommit={setSeconds} />
            </label>
            <label>
              {tr('Minutes')}
              <NumberField value={minutes} min={1} max={120} onCommit={setMinutes} />
            </label>
            <label>
              {tr('Maximum matches')}
              <NumberField value={limit} min={1} max={automatic ? 10 : 120} onCommit={setLimit} />
            </label>
          </div>
          {automatic ? (
            <div className="region-sharing">
              <div className="region-line">
                <label htmlFor="watch-goal">{tr('Goal for each match')}</label>
                <DictationButton
                  compact
                  target={directory}
                  destination={tr('Goal')}
                  maxLength={8000 - goal.length}
                  onUse={(value) =>
                    setGoal((previous) => (previous + ' ' + value).trim().slice(0, 8000))
                  }
                />
              </div>
              <textarea
                id="watch-goal"
                rows={3}
                value={goal}
                maxLength={8000}
                placeholder={tr('Check the result against these requirements…')}
                onChange={(e) => setGoal(e.target.value)}
              />
              <label className="region-check">
                <input
                  type="checkbox"
                  checked={picture}
                  disabled={!ocr && !accessibility}
                  onChange={(e) => setPicture(e.target.checked)}
                />
                {tr('Include the cropped picture')}
              </label>
              <label>
                {tr('Provider')}
                <ChoiceButton
                  label={tr('Provider')}
                  value={selected?.id ?? ''}
                  placeholder={tr('Choose provider')}
                  choices={(available ?? []).map((p) => ({
                    value: p.id,
                    label: p.name + ' · ' + p.model,
                  }))}
                  disabled={!available?.length}
                  onChoose={setProvider}
                />
              </label>
              {available?.length === 0 && (
                <p>
                  {tr(
                    'Choose an available connection in Model Settings or install a supported client.',
                  )}
                </p>
              )}
              <p>
                {tr(
                  'Each match sends {filter} to one provider. Check for private details. Charges may apply.',
                  {
                    filter: [
                      picture && tr('the crop'),
                      ocr && tr('recognized text'),
                      accessibility && tr('visible controls'),
                    ]
                      .filter(Boolean)
                      .join(tr(' and ')),
                  },
                )}
              </p>
              {problem && <p role="alert">{trMessage(problem)}</p>}
            </div>
          ) : (
            <p>
              {sharing === 'local'
                ? tr('Only the latest matching snapshot stays in Viewer. Nothing is sent.')
                : tr(
                    'Capture pauses at each match. You choose whether to share a snapshot or resume.',
                  )}
            </p>
          )}
          <p>
            {tr('Stop at any time from the title bar. Closing this Viewer window ends the watch.')}
          </p>
        </fieldset>
      </div>
      <footer>
        <button className="dialog-leading-action" disabled={busy} onClick={back}>
          {tr('Back')}
        </button>
        <button
          className="primary"
          disabled={busy || !valid.success || (automatic && !selected)}
          onClick={() => {
            if (valid.success) submit(valid.data);
          }}
        >
          {tr('Start Watch…')}
        </button>
      </footer>
    </>
  );
}
