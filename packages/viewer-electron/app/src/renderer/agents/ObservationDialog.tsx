import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import {
  observationEvidence,
  wholeArea,
  type ObservationFrame,
  type ObservationWindow,
  type ObservationRequest,
  type ObservationReply,
  type WatchSummary,
} from '@/domain/agents/observation';
import type { WorkPlan } from '@/domain/agents/delegation';
import { errorText } from '@/renderer/ui/error-text';
import { CopyButton, Dialog, Loading } from '@/renderer/ui/primitives';
import { report } from '@/renderer/state/store';
import { RegionCrop, RegionImage } from './RegionCrop';
import { WatchEditor } from './WatchEditor';
import { WorkDialog, type WorkOptions } from './WorkDialog';
import './observation.css';

type Stage = 'source' | 'crop' | 'review' | 'options' | 'watch';
export function ObservationDialog({
  directory,
  initial,
  context: readerContext,
  onClose,
}: {
  directory: string;
  initial?: ObservationFrame;
  context?: (area: ObservationFrame['area']) => WorkPlan['evidence'];
  onClose(): void;
}) {
  const [stage, setStage] = useState<Stage>(initial ? 'crop' : 'source');
  const [windows, setWindows] = useState<ObservationWindow[]>();
  const [filter, setFilter] = useState('');
  const [source, setSource] = useState(initial);
  const [area, select] = useState(wholeArea);
  const [frame, setFrame] = useState<ObservationFrame>();
  const [ocr, setOCR] = useState(false);
  const [accessibility, setControls] = useState(false);
  const [include, setInclude] = useState(false);
  const [watch, setWatch] = useState<WatchSummary>();
  const [work, setWork] = useState<WorkOptions>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const serial = useRef(0);
  const apply = (reply: ObservationReply) => {
    if (reply.kind === 'frame') {
      if (source) {
        setFrame(reply.frame);
        setStage('review');
      } else {
        setSource(reply.frame);
        select(wholeArea);
        setStage('crop');
      }
    }
    if (reply.kind === 'windows') {
      setWindows(reply.windows);
      setFilter('');
    }
    if (reply.kind === 'status' && reply.watch) {
      setWatch(reply.watch);
      setFrame(reply.frame);
      setSource(undefined);
      setStage('watch');
    }
  };
  const submit = async (request: ObservationRequest) => {
    if (busy && request.kind !== 'stop') return;
    const generation = ++serial.current;
    setBusy(true);
    setProblem('');
    try {
      const reply = await window.viewer.observeRegion(request);
      if (generation !== serial.current) return;
      if (request.kind === 'stop') {
        onClose();
        return;
      }
      apply(reply);
    } catch (error) {
      if (generation === serial.current) setProblem(errorText(error));
    } finally {
      if (generation === serial.current) setBusy(false);
    }
  };
  const stopped = useEffectEvent(() => {
    if (stage === 'watch') onClose();
  });
  useEffect(() => {
    let live = true;
    const refresh = async () => {
      const version = serial.current;
      try {
        const reply = await window.viewer.observeRegion({ kind: 'status' });
        if (live && version === serial.current && reply.kind === 'status' && reply.watch) {
          setWatch(reply.watch);
          setSource(undefined);
          setFrame(reply.frame);
          setStage('watch');
        }
      } catch (error) {
        if (live) setProblem(errorText(error));
      }
    };
    if (!initial) void refresh();
    const off = window.viewer.onEvent((event) => {
      if (!live || event.type !== 'observation') return;
      if (event.watch) void refresh();
      else stopped();
    });
    return () => {
      live = false;
      off();
    };
  }, [initial]);
  const dismiss = () => {
    if (busy) return;
    if (stage !== 'watch' || (watch?.state !== 'watching' && watch?.state !== 'review'))
      void window.viewer.observeRegion({ kind: 'stop' }).catch(report);
    onClose();
  };
  if (work) return <WorkDialog {...work} onClose={() => setWork(undefined)} />;
  const list = windows?.filter((item) =>
    (item.application + ' ' + item.title).toLowerCase().includes(filter.toLowerCase().trim()),
  );
  const monitoring = watch?.state === 'watching' || watch?.state === 'review';
  const title = {
    source: tr('Inspect Window'),
    crop: tr('Select Region'),
    review: tr('Review Region'),
    options: tr('Watch Region'),
    watch: tr('Window Watch'),
  }[stage];
  const context = frame && readerContext?.(frame.area);
  const evidence = frame
    ? [...observationEvidence(frame), ...(include && context ? context : [])]
    : [];
  const text = evidence.map((item) => item.text).join('\n\n');
  return (
    <Dialog wide className="region-dialog" title={title} onClose={dismiss}>
      {problem && (
        <div className="region-warning" role="alert">
          {trMessage(problem)}
        </div>
      )}
      {stage === 'source' && (
        <>
          <div className="region-body">
            <p>
              {tr(
                'Choose one window on this Mac, then select the region you need. The snapshot stays local until you decide to share it.',
              )}
            </p>
            {windows && (
              <>
                <input
                  aria-label={tr('Filter windows')}
                  type="search"
                  value={filter}
                  placeholder={tr('Find an app or window')}
                  onChange={(e) => setFilter(e.target.value)}
                />
                <div className="region-windows">
                  {list?.map((item) => (
                    <button
                      key={item.id}
                      disabled={busy}
                      onClick={() => void submit({ kind: 'window', id: item.id })}
                    >
                      <strong>{item.application}</strong>
                      <span>{item.title || tr('Untitled window')}</span>
                    </button>
                  ))}
                  {!list?.length && (
                    <p>
                      {windows.length
                        ? tr('No matching windows.')
                        : tr('No other visible windows. Show a window and refresh.')}
                    </p>
                  )}
                </div>
              </>
            )}
            {busy && <Loading label={tr('Waiting for window access…')} />}
          </div>
          <footer>
            <button disabled={busy} onClick={dismiss}>
              {tr('Cancel')}
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() => void submit({ kind: 'windows' })}
            >
              {windows ? tr('Refresh') : tr('Choose Window…')}
            </button>
          </footer>
        </>
      )}
      {stage === 'crop' && source && (
        <>
          <div className="region-body">
            <fieldset disabled={busy}>
              <strong className="region-name">{source.name}</strong>
              <RegionCrop frame={source} area={area} change={select} />
              <div className="region-checks">
                <label className="region-check">
                  <input type="checkbox" checked={ocr} onChange={(e) => setOCR(e.target.checked)} />
                  {tr('Recognize text')}
                </label>
                {source.source === 'window' && (
                  <label className="region-check">
                    <input
                      type="checkbox"
                      checked={accessibility}
                      onChange={(e) => setControls(e.target.checked)}
                    />
                    {tr('Include visible control labels')}
                  </label>
                )}
              </div>
              {busy ? (
                <Loading label={tr('Reading the selected region…')} />
              ) : (
                <p>{tr('Processing stays on this Mac. Review the crop before sharing.')}</p>
              )}
            </fieldset>
          </div>
          <footer>
            {source.source === 'window' && (
              <button
                className="dialog-leading-action"
                disabled={busy}
                onClick={() => {
                  setSource(undefined);
                  setStage('source');
                }}
              >
                {tr('Back')}
              </button>
            )}
            <button disabled={busy} onClick={dismiss}>
              {tr('Cancel')}
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                void submit({ kind: 'inspect', id: source.id, area, ocr, accessibility })
              }
            >
              {tr('Review Region')}
            </button>
          </footer>
        </>
      )}
      {stage === 'options' && frame && (
        <WatchEditor
          {...{ frame, directory, ocr, accessibility, busy }}
          back={() => setStage('review')}
          submit={(settings) => void submit(settings)}
        />
      )}
      {(stage === 'review' || stage === 'watch') && (
        <>
          <div className="region-body">
            {watch && (
              <div className="region-state">
                <strong>{watch.name}</strong>
                <p role="status">{trMessage(watch.detail)}</p>
                <p>
                  {tr('{checked} checks · {matches} of {limit} matches', {
                    checked: watch.checked,
                    matches: watch.matches,
                    limit: watch.limit,
                  })}
                  {monitoring &&
                    tr(' · Until {toLocaleTimeString}', {
                      toLocaleTimeString: new Date(watch.end).toLocaleTimeString(),
                    })}
                </p>
                {watch.runID && (
                  <button onClick={() => setWork({ directory, runID: watch.runID })}>
                    {tr('View Agent Run')}
                  </button>
                )}
              </div>
            )}
            {frame && (
              <>
                <div className="region-preview">
                  <RegionImage picture={frame.picture} alt={tr('Selected region')} />
                </div>
                <p>
                  {tr('{width} × {height} px · {toLocaleTimeString}', {
                    width: frame.width,
                    height: frame.height,
                    toLocaleTimeString: new Date(frame.time).toLocaleTimeString(),
                  })}
                </p>
                {frame.text && (
                  <section>
                    <strong>{tr('Recognized text')}</strong>
                    <div className="region-text">{frame.text}</div>
                  </section>
                )}
                {frame.controls && (
                  <section>
                    <strong>{tr('Visible controls')}</strong>
                    <div className="region-text">{frame.controls}</div>
                  </section>
                )}
                {ocr && !frame.text && <p>{tr('No text recognized in this region.')}</p>}
                {accessibility && !frame.controls && (
                  <p>{tr('No control labels found in this region.')}</p>
                )}
                {!!context?.length && (
                  <section>
                    <label className="region-check">
                      <input
                        type="checkbox"
                        checked={include}
                        onChange={(e) => setInclude(e.target.checked)}
                      />
                      {tr('Include preview context')}
                    </label>
                    {context.map((item, i) => (
                      <div className="region-text" key={i}>
                        <strong>{item.name}</strong>
                        {'\n' + item.text}
                      </div>
                    ))}
                  </section>
                )}
              </>
            )}
          </div>
          <footer>
            {source && (
              <button className="dialog-leading-action" onClick={() => setStage('crop')}>
                {tr('Adjust Region')}
              </button>
            )}
            {monitoring && (
              <button
                className="danger dialog-leading-action"
                onClick={() => void submit({ kind: 'stop' })}
              >
                {tr('Stop Watching')}
              </button>
            )}
            {frame && <CopyButton copy={{ text }} appearance="text" label={tr('Copy Details')} />}
            {source?.source === 'window' && (
              <button onClick={() => setStage('options')}>{tr('Watch…')}</button>
            )}
            {watch?.state === 'review' && (
              <button disabled={busy} onClick={() => void submit({ kind: 'resume', id: watch.id })}>
                {tr('Resume')}
              </button>
            )}
            {frame && watch?.sharing !== 'automatic' && (
              <button
                className="primary"
                onClick={() => setWork({ directory, evidence, picture: frame.picture })}
              >
                {tr('Ask About Region…')}
              </button>
            )}
            {watch && (
              <button disabled={busy} onClick={dismiss}>
                {monitoring ? tr('Hide') : tr('Done')}
              </button>
            )}
          </footer>
        </>
      )}
    </Dialog>
  );
}
