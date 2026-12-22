import { tr, trMessage } from '@/domain/language/text';
import { useCallback, useEffect, useState } from 'react';
import type { CanvasDocument } from '@/domain/canvases/document';
import type {
  ReconstructionJob,
  ReconstructionReply,
  ReconstructionSummary,
} from '@/domain/canvases/reconstruction';
import { reconstructionCredentialID } from '@/domain/canvases/reconstruction';
import { errorText } from '@/renderer/ui/error-text';
import { providerSegmentation } from '@/domain/models/providers';
import { useViewer } from '@/renderer/state/store';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';

const jobStateLabels: Record<ReconstructionJob['state'], string> = {
  prepared: tr('Prepared'),
  submitting: tr('Submitting'),
  'submission-unknown': tr('Submission unknown'),
  queued: tr('Queued'),
  running: tr('Running'),
  'cancel-requested': tr('Cancellation requested'),
  cancelled: tr('Canceled'),
  succeeded: tr('Succeeded'),
  failed: tr('Failed'),
};

export function ReconstructionPanel({
  document,
  onClose,
}: {
  document: CanvasDocument;
  onClose(): void;
}) {
  const providers = useViewer((state) => state.settings.settings.providers).filter((provider) =>
    providerSegmentation(provider),
  );
  const photos = document.assets.filter((asset) => asset.mime.startsWith('image/'));
  const [selectedAsset, setAssetID] = useState('');
  const [selectedProvider, setProviderID] = useState('');
  const assetID = photos.find((asset) => asset.id === selectedAsset)?.id ?? photos[0]?.id ?? '';
  const providerID =
    providers.find((provider) => provider.id === selectedProvider)?.id ?? providers[0]?.id ?? '';
  const [prompt, setPrompt] = useState('');
  const [job, setJob] = useState<ReconstructionJob>();
  const [jobs, setJobs] = useState<ReconstructionSummary[]>([]);
  const configured = useViewer((state) =>
    state.settings.credentials.includes(reconstructionCredentialID),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const receive = useCallback((reply: ReconstructionReply) => {
    if (reply.job) {
      setJob(reply.job);
      setJobs((previous) => [reply.job!, ...previous.filter((item) => item.id !== reply.job!.id)]);
    }
    if (reply.jobs) setJobs(reply.jobs);
  }, []);
  useEffect(() => {
    let live = true;
    void window.viewer
      .reconstruction({ kind: 'list', canvasID: document.id })
      .then(async (reply) => {
        if (!live) return;
        receive(reply);
        const first = reply.jobs?.[0];
        if (first) {
          const selected = await window.viewer.reconstruction({ kind: 'get', id: first.id });
          if (live) receive(selected);
        }
      })
      .catch((value: unknown) => {
        if (live) setError(errorText(value));
      });
    return () => {
      live = false;
    };
  }, [document.id, receive]);
  const running =
    !!job && ['queued', 'running', 'cancel-requested', 'submitting'].includes(job.state);
  const jobID = job?.id;
  useEffect(() => {
    if (!jobID || !running) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const reply = await window.viewer.reconstruction({ kind: 'get', id: jobID });
        if (live) receive(reply);
      } catch (value) {
        if (live) setError(errorText(value));
      }
      if (live) timer = setTimeout(() => void poll(), 3000);
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [jobID, running, receive]);
  const run = async (work: () => Promise<ReconstructionReply | void>) => {
    setBusy(true);
    setError('');
    try {
      const reply = await work();
      if (reply) receive(reply);
    } catch (value) {
      setError(errorText(value));
    } finally {
      setBusy(false);
    }
  };
  return (
    <aside className="reconstruction-panel" aria-label={tr('3D reconstruction')}>
      <header>
        <strong>{tr('Photo to 3D')}</strong>
        <button onClick={onClose} aria-label={tr('Close 3D reconstruction')}>
          {tr('Close')}
        </button>
      </header>
      <p>
        {tr(
          'Select one object with Meta SAM, then reconstruct it with SAM 3D Objects hosted by fal.',
        )}
      </p>
      <label>
        {tr('Photo')}
        <ChoiceButton
          label={tr('Source photo')}
          placeholder={tr('No photos')}
          disabled={!photos.length}
          value={assetID}
          choices={photos.map((asset) => ({ value: asset.id, label: asset.name }))}
          onChoose={setAssetID}
        />
      </label>
      {!photos.length && <p>{tr('Drop a photo on the canvas to attach it.')}</p>}
      <label>
        {tr('Selection model')}
        <ChoiceButton
          label={tr('Selection model')}
          placeholder={tr('No selection models')}
          disabled={!providers.length}
          value={providerID}
          choices={providers.map((provider) => ({ value: provider.id, label: provider.name }))}
          onChoose={setProviderID}
        />
      </label>
      {!providers.length && <p>{tr('Add a selection model in Model Settings.')}</p>}
      <label>
        {tr('Object')}
        <input
          value={prompt}
          maxLength={300}
          placeholder={tr('For example: the desk lamp')}
          onChange={(event) => setPrompt(event.target.value)}
        />
      </label>
      <button
        disabled={busy || running || !assetID || !providerID || !prompt.trim()}
        onClick={() =>
          void run(() =>
            window.viewer.reconstruction({
              kind: 'prepare',
              canvasID: document.id,
              assetID,
              providerID,
              prompt,
            }),
          )
        }
      >
        {busy ? tr('Working…') : tr('Find Object')}
      </button>
      <button
        onClick={() =>
          void window.viewer
            .openSettings('settings.providers')
            .catch((value: unknown) => setError(errorText(value)))
        }
      >
        {tr('Model Settings…')}
      </button>
      {!configured && (
        <p>{tr('Add your separate fal key in Settings → Models → 3D reconstruction.')}</p>
      )}
      {jobs.length > 1 && (
        <ChoiceButton
          label={tr('Saved reconstructions')}
          value={job?.id ?? ''}
          choices={jobs.map((item) => ({
            value: item.id,
            label: item.prompt,
            detail: jobStateLabels[item.state],
          }))}
          onChoose={(id) => void run(() => window.viewer.reconstruction({ kind: 'get', id }))}
        />
      )}
      {job && (
        <>
          <figure className="reconstruction-photo">
            <img src={job.image} alt={tr('Source photo')} />
            <img
              src={job.image}
              alt={tr('Selected object')}
              style={{ maskImage: `url("${job.mask}")`, maskMode: 'luminance' }}
            />
          </figure>
          <p role="status">
            {job.prompt} · {jobStateLabels[job.state]}
          </p>
          {job.state === 'prepared' && (
            <button
              disabled={busy || !configured}
              onClick={() =>
                void run(() => window.viewer.reconstruction({ kind: 'start', id: job.id }))
              }
            >
              {tr('Generate 3D…')}
            </button>
          )}
          {running && (
            <button
              disabled={busy}
              onClick={() =>
                void run(() => window.viewer.reconstruction({ kind: 'cancel', id: job.id }))
              }
            >
              {tr('Request Cancellation')}
            </button>
          )}
          {job.state === 'cancel-requested' && (
            <p>{tr('fal may still complete a request that is already running.')}</p>
          )}
          {job.state === 'succeeded' && job.assetID && (
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const latest = await window.viewer.canvas({ kind: 'read', id: document.id });
                  await window.viewer.canvas({
                    kind: 'model',
                    id: document.id,
                    assetID: job.assetID!,
                    revision: latest.document.revision,
                  });
                })
              }
            >
              {tr('Show Model in Canvas')}
            </button>
          )}
          {job.remoteID && (
            <small>{tr('fal request {remoteID}', { remoteID: job.remoteID })}</small>
          )}
          {job.error && <p role="alert">{trMessage(job.error)}</p>}
        </>
      )}
      {error && <p role="alert">{trMessage(error)}</p>}
    </aside>
  );
}
