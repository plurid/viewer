import { tr, trMessage } from '@/domain/language/text';
import { ReconstructionPanel } from './ReconstructionPanel';
import { canvasInputWriter } from './input-writer';
import { flushCanvasWrites } from './writes';
import { acceptsDrop, droppedPaths } from '@/renderer/explorer/sections';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { CanvasPane as Pane } from '@/domain/contracts';
import type { CanvasDocument } from '@/domain/canvases/document';
import { canvasStateSchema } from '@/domain/canvases/document';
import { errorText } from '@/renderer/ui/error-text';
import { useWorkspace } from '@/renderer/workspace/context';
import { updatePane, report } from '@/renderer/state/store';
import { Empty, Loading } from '@/renderer/ui/primitives';
import { Disclosure } from '@/renderer/ui/Disclosure';
import { MenuButton } from '@/renderer/ui/ChoiceMenu';
import { CanvasSources } from './CanvasSources';
import { ResultReview } from './ResultReview';
import type { PendingCanvasResult } from './ResultReview';
import { canvasResultSchema } from '@/domain/canvases/results';
import './canvas.css';
import {
  canvasActionsSchema,
  canvasActionIssue,
  canvasActionInputSchema,
  canvasActionOutputSchema,
} from '@/domain/canvases/actions';
import type { CanvasActionRun } from '@/domain/canvases/actions';

export default function CanvasPlane({ pane }: { pane: Pane }) {
  const workspace = useWorkspace();
  const inspectorGroup = useId();
  const [document, setDocument] = useState<CanvasDocument>();
  const [url, setURL] = useState('');
  const [error, setError] = useState('');
  const [proposal, setProposal] = useState('');
  const [reconstruct, setReconstruct] = useState(false);
  const [source, setSource] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [result, setResult] = useState<PendingCanvasResult>();
  const [saved, setSaved] = useState('');
  const [actionRun, setActionRun] = useState<CanvasActionRun>();
  const iframe = useRef<HTMLIFrameElement>(null);
  const current = useRef(document);
  const receive = useCallback((value: CanvasDocument, render = true) => {
    const previous = current.current;
    if (
      !previous ||
      value.revision > previous.revision ||
      (value.revision === previous.revision && value.stateRevision >= previous.stateRevision)
    ) {
      current.current = value;
      if (render) setDocument(value);
    }
  }, []);
  const fail = (value: unknown) => setError(errorText(value));
  useEffect(() => {
    let live = true;
    const unsubscribe = window.viewer.onEvent((event) => {
      if (live && event.type === 'canvas' && event.document.id === pane.canvasID)
        receive(event.document);
      if (live && event.type === 'canvas-action' && event.event.run.canvasID === pane.canvasID)
        setActionRun(event.event.run);
    });
    void window.viewer
      .canvas({ kind: 'read', id: pane.canvasID })
      .then((reply) => {
        if (live) receive(reply.document);
      })
      .catch((value: unknown) => {
        if (live) fail(value);
      });
    return () => {
      live = false;
      unsubscribe();
    };
  }, [pane.canvasID, receive]);
  const title = document?.title;
  useEffect(() => {
    if (title && pane.title !== title) updatePane(pane.id, { title });
  }, [title, pane.id, pane.title]);

  const revision = document?.revision;
  const enabled = document?.enabled !== false;
  useEffect(() => {
    if (revision === undefined || stopped || !enabled) {
      setURL('');
      return;
    }
    let live = true;
    let capability: string | undefined;
    let port: MessagePort | undefined;
    const frameID = crypto.randomUUID();
    const unsubscribeActions = window.viewer.onEvent((event) => {
      if (!live) return;
      if (
        event.type === 'canvas' &&
        event.document.id === pane.canvasID &&
        event.document.revision === revision
      )
        port?.postMessage({ kind: 'state', state: event.document.state });
      if (event.type !== 'canvas-action' || event.event.run.canvasID !== pane.canvasID) return;
      const action = event.event;
      if (action.run.frameID !== frameID) return;
      if (action.kind === 'invoke')
        port?.postMessage({ kind: 'invoke-action', run: action.run, state: action.state });
      else port?.postMessage({ kind: 'cancel-action', runID: action.run.id });
    });
    let writes = Promise.resolve();
    const saveInput = canvasInputWriter(
      async (patch) => {
        const latest = current.current;
        if (!latest || latest.revision !== revision) return;
        const reply = await window.viewer.canvas({
          kind: 'state',
          id: pane.canvasID,
          revision: latest.stateRevision,
          contentRevision: revision,
          patch,
        });
        receive(reply.document, live);
      },
      async (value) => {
        if (live) {
          fail(value);
          port?.postMessage({ kind: 'error', message: errorText(value) });
        }
        try {
          const saved = await window.viewer.canvas({ kind: 'read', id: pane.canvasID });
          receive(saved.document, live);
          if (live) {
            port?.postMessage({ kind: 'state', state: saved.document.state });
          }
        } catch {
          /* Keep the failed revision visible for review. */
        }
      },
    );
    let observationSent = false;
    let errorObserved = false;
    const observe = (status: 'ready' | 'error', message?: string) => {
      if (!live || (observationSent && status === 'ready')) return;
      if (status === 'error' && errorObserved) return;
      if (status === 'error') errorObserved = true;
      observationSent = true;
      void window.viewer
        .canvas({ kind: 'observe', id: pane.canvasID, revision, status, message })
        .catch(report);
    };
    const timeout = setTimeout(() => {
      if (!observationSent) {
        setError(
          tr("The canvas didn't finish loading. Reload it, or ask the conversation to fix it."),
        );
        observe('error', tr('Canvas loading timed out.'));
      }
    }, 4500);
    setError('');
    setURL('');
    const connect = (event: MessageEvent) => {
      if (
        event.source !== iframe.current?.contentWindow ||
        event.data?.kind !== 'viewer-canvas-ready' ||
        event.data.id !== pane.canvasID ||
        event.data.revision !== revision ||
        port
      )
        return;
      const channel = new MessageChannel();
      port = channel.port1;
      port.onmessage = (message) => {
        const value = message.data;
        if (!live || !value || typeof value !== 'object') return;
        if (value.kind === 'ready') observe('ready');
        else if (value.kind === 'actions') {
          const parsed = canvasActionsSchema.safeParse(value.actions);
          if (!parsed.success) {
            const message = canvasActionIssue(parsed.error);
            setError(message);
            observe('error', message);
            return;
          }
          writes = writes
            .then(async () => {
              if (live)
                await window.viewer.canvas({
                  kind: 'register-actions',
                  id: pane.canvasID,
                  revision,
                  frameID,
                  actions: parsed.data,
                });
            })
            .catch(fail);
        } else if (value.kind === 'action-result' && typeof value.runID === 'string') {
          const output = canvasActionOutputSchema.safeParse(value.output);
          void window.viewer
            .canvas({
              kind: 'complete-action',
              id: pane.canvasID,
              frameID,
              runID: value.runID,
              ...(output.success ? { output: output.data } : {}),
              error:
                typeof value.error === 'string'
                  ? value.error.slice(0, 1000)
                  : output.success
                    ? undefined
                    : canvasActionIssue(output.error),
            })
            .catch(report);
        } else if (
          value.kind === 'invoke-action' &&
          typeof value.action === 'string' &&
          typeof value.id === 'string'
        ) {
          void writes
            .then(async () => {
              const latest = current.current;
              if (!live || !latest) throw new Error(tr('The canvas was closed.'));
              const reply = await window.viewer.canvas({
                kind: 'invoke-action',
                id: pane.canvasID,
                revision,
                stateRevision: latest.stateRevision,
                action: value.action,
                input: canvasActionInputSchema.parse(value.input),
              });
              receive(reply.document);
              const run = reply.actionRun;
              port?.postMessage({
                kind: 'action-response',
                id: value.id,
                result: run?.result,
                error:
                  run?.status === 'completed'
                    ? undefined
                    : run?.error || tr('Action did not complete.'),
              });
            })
            .catch((error: unknown) => {
              port?.postMessage({
                kind: 'action-response',
                id: value.id,
                error: errorText(error),
              });
            });
        } else if (value.kind === 'export') {
          const parsed = canvasResultSchema.safeParse(value.result);
          if (!parsed.success) {
            setError(parsed.error.issues[0]?.message ?? tr('Invalid result.'));
            return;
          }
          void writes
            .then(() => {
              const latest = current.current;
              if (!live || !latest || latest.revision !== revision) return;
              if (JSON.stringify(latest.state) !== JSON.stringify(value.state))
                throw new Error(
                  tr('The inputs changed or could not be saved. Prepare the result again.'),
                );
              setResult({ result: parsed.data, revision, stateRevision: latest.stateRevision });
            })
            .catch(fail);
        } else if (value.kind === 'state') {
          const patch = canvasStateSchema.safeParse(value.patch);
          if (!patch.success) {
            setError(tr('The canvas sent invalid saved values.'));
            return;
          }
          try {
            writes = saveInput(patch.data);
          } catch (value) {
            fail(value);
          }
        } else if (value.kind === 'source' && typeof value.assetID === 'string') {
          const snapshot = current.current?.sources.find((item) => item.id === value.assetID);
          if (snapshot) {
            setSourcesOpen(true);
            return;
          }
          const asset = current.current?.assets.find((asset) => asset.id === value.assetID);
          // A generated frame requests a review; it never opens files or performs actions itself.
          if (asset?.source) setProposal(tr('Open source: ') + asset.source);
        } else if (value.kind === 'proposal' && typeof value.text === 'string')
          setProposal(value.text.slice(0, 4000));
        else if (value.kind === 'error' && typeof value.message === 'string') {
          setError(value.message.slice(0, 1000));
          observe('error', value.message.slice(0, 1000));
        }
      };
      port.start();
      iframe.current!.contentWindow!.postMessage({ kind: 'viewer-canvas-connect' }, '*', [
        channel.port2,
      ]);
    };
    window.addEventListener('message', connect);
    void window.viewer
      .canvas({ kind: 'preview', id: pane.canvasID })
      .then((reply) => {
        if (!reply.preview) throw new Error(tr("Viewer couldn't open the canvas preview."));
        capability = reply.preview.id;
        if (live) {
          receive(reply.document);
          setURL(reply.preview.url);
        } else void window.viewer.htmlPreviewClose(capability).catch(report);
      })
      .catch((value: unknown) => {
        if (live) fail(value);
      });
    return () => {
      live = false;
      clearTimeout(timeout);
      window.removeEventListener('message', connect);
      unsubscribeActions();
      void window.viewer
        .canvas({ kind: 'detach-actions', id: pane.canvasID, frameID })
        .catch(report);
      port?.close();
      if (capability) void window.viewer.htmlPreviewClose(capability).catch(report);
    };
  }, [pane.canvasID, revision, stopped, enabled, reload, receive]);

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await flushCanvasWrites();
      await work();
    } catch (value) {
      fail(value);
    } finally {
      setBusy(false);
    }
  };
  if (!document)
    return error ? (
      <Empty icon="warning" title={tr("Can't open this canvas")} detail={error} />
    ) : (
      <Loading label={tr('Opening canvas…')} />
    );
  return (
    <section
      className="canvas-plane"
      data-canvas-id={pane.canvasID}
      aria-label={tr('Agent canvas')}
      onDragOver={(event) => {
        if (acceptsDrop(event)) event.preventDefault();
      }}
      onDrop={(event) => {
        if (!acceptsDrop(event)) return;
        event.preventDefault();
        void act(async () => {
          for (const path of await droppedPaths(event))
            receive(
              (await window.viewer.canvas({ kind: 'attach', id: pane.canvasID, path })).document,
            );
        });
      }}
    >
      <header className="canvas-toolbar" data-viewer-overlay-protected="canvas-toolbar">
        <button
          onClick={() => void workspace.openChat(document.conversationID, pane.id).catch(fail)}
        >
          {tr('Conversation')}
        </button>
        <span className="canvas-revision">
          {tr('Revision {revision}', { revision: document.revision })}
        </span>
        <button onClick={() => workspace.openToolLibrary(pane.id)}>{tr('Tool Library')}</button>
        <MenuButton
          label={tr('Tools')}
          className="canvas-tools"
          disabled={busy}
          items={[
            { value: 'source', label: source ? tr('Hide Source Code') : tr('Show Source Code') },
            { value: 'reload', label: tr('Reload') },
            ...(document.history.length ? [{ value: 'undo', label: tr('Undo Revision') }] : []),
            { value: '3d', label: tr('Photo to 3D') },
          ]}
          onChoose={(choice) => {
            if (choice === 'source') setSource(!source);
            if (choice === 'reload') {
              void act(async () => {
                setStopped(false);
                setReload((value) => value + 1);
              });
            }
            if (choice === '3d') setReconstruct(!reconstruct);
            if (choice === 'undo')
              void act(async () =>
                receive(
                  (
                    await window.viewer.canvas({
                      kind: 'undo',
                      id: document.id,
                      revision: document.revision,
                    })
                  ).document,
                ),
              );
          }}
        />
        <button
          disabled={stopped || !enabled}
          onClick={() => {
            if (actionRun?.status === 'running' && actionRun.actorKind === 'model')
              void window.viewer.chat({ kind: 'stop', id: document.conversationID }).catch(fail);
            setStopped(true);
          }}
        >
          {tr('Stop')}
        </button>
        <button
          disabled={busy}
          onClick={() =>
            void act(async () => {
              const result = await window.viewer.canvas({ kind: 'export', id: document.id });
              if (result.exported)
                await workspace.openPath(result.exported, {
                  paneID: pane.id,
                  linked: true,
                  activate: true,
                });
            })
          }
        >
          {tr('Export Canvas…')}
        </button>
        {document.fork && (
          <>
            <button
              onClick={() => void workspace.openCanvas(document.fork!.id, pane.id).catch(fail)}
            >
              {tr('Compare Original')}
            </button>
            <button
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const result = await window.viewer.canvas({
                    kind: 'apply',
                    id: document.id,
                    revision: document.revision,
                  });
                  await workspace.openCanvas(result.document.id, pane.id);
                })
              }
            >
              {tr('Apply to Original')}
            </button>
          </>
        )}
      </header>
      {actionRun && (
        <div className="canvas-action-status" role="status" data-status={actionRun.status}>
          <span>
            {actionRun.actor} · {actionRun.label}
          </span>
          <span>
            {actionRun.status === 'running'
              ? tr('Running…')
              : actionRun.status === 'completed'
                ? tr('Completed')
                : trMessage(actionRun.error)}
          </span>
          {actionRun.status === 'running' && (
            <button
              onClick={() => {
                void window.viewer.canvas({ kind: 'cancel-action', id: document.id }).catch(fail);
                if (actionRun.actorKind === 'model')
                  void window.viewer
                    .chat({ kind: 'stop', id: document.conversationID })
                    .catch(fail);
              }}
            >
              {tr('Take over')}
            </button>
          )}
        </div>
      )}
      <div className="canvas-inspectors" aria-label={tr('Canvas details')}>
        {!!document.sources.length && (
          <Disclosure
            variant="compact"
            className="canvas-inspector"
            group={inspectorGroup}
            closeOnEscape
            summary={tr('Sources ({count})', { count: document.sources.length })}
            open={sourcesOpen}
            onOpenChange={setSourcesOpen}
          >
            <CanvasSources
              sources={document.sources}
              paneID={pane.id}
              busy={busy}
              onError={fail}
              onRefresh={(sourceID) =>
                void act(async () =>
                  receive(
                    (
                      await window.viewer.canvas({
                        kind: 'refresh-source',
                        id: document.id,
                        sourceID,
                        revision: document.revision,
                      })
                    ).document,
                  ),
                )
              }
            />
          </Disclosure>
        )}
        <Disclosure
          variant="compact"
          className="canvas-inspector"
          group={inspectorGroup}
          closeOnEscape
          summary={tr('Assets ({count})', { count: document.assets.length })}
        >
          <p className="canvas-assets-hint">{tr('Drop files onto the canvas to add assets.')}</p>
          <ul className="canvas-assets">
            {document.assets.map((asset) => (
              <li key={asset.id}>
                <div className="canvas-asset-name">
                  <span>{asset.name}</span>
                  {asset.provenance && <small>{asset.provenance}</small>}
                </div>
                {asset.source && (
                  <button
                    onClick={() =>
                      void workspace
                        .openPath(asset.source!, { paneID: pane.id, linked: true, activate: true })
                        .catch(fail)
                    }
                    aria-label={tr('Open Source for {name}', { name: asset.name })}
                  >
                    {tr('Open Source')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Disclosure>
      </div>
      {error && (
        <p className="canvas-message" role="alert">
          {trMessage(error)}
        </p>
      )}
      {result && (
        <ResultReview
          pending={result}
          busy={busy}
          stale={
            result.revision !== document.revision || result.stateRevision !== document.stateRevision
          }
          onCancel={() => setResult(undefined)}
          onSave={() =>
            void act(async () => {
              const reply = await window.viewer.canvas({
                kind: 'save-result',
                id: document.id,
                ...result,
              });
              if (reply.saved) {
                setSaved(reply.saved);
                setResult((pending) => (pending === result ? undefined : pending));
              }
            })
          }
        />
      )}
      {saved && (
        <div className="canvas-message" role="status">
          <button
            onClick={() =>
              void workspace
                .openPath(saved, { paneID: pane.id, linked: true, activate: true })
                .catch(fail)
            }
          >
            {tr('Open Saved File')}
          </button>
          <span>{saved.split(/[\\/]/).at(-1)}</span>
        </div>
      )}
      {proposal && (
        <div className="canvas-message">
          <p>{proposal}</p>
          <button
            onClick={() =>
              void act(async () => {
                const result = await window.viewer.chat({
                  kind: 'open',
                  id: document.conversationID,
                });
                if (Array.isArray(result)) return;
                await window.viewer.chat({
                  kind: 'draft',
                  id: result.id,
                  text: proposal,
                  revision: result.draftRevision + 1,
                });
                setProposal('');
                await workspace.openChat(result.id, pane.id);
              })
            }
          >
            {tr('Review in Chat')}
          </button>
          <button onClick={() => setProposal('')}>{tr('Dismiss')}</button>
        </div>
      )}
      <div className="canvas-body">
        {reconstruct && (
          <ReconstructionPanel document={document} onClose={() => setReconstruct(false)} />
        )}
        {source && (
          <div className="canvas-source">
            <pre tabIndex={0}>{document.html}</pre>
            <Disclosure variant="compact" summary={tr('Saved values')}>
              <pre>{JSON.stringify(document.state, null, 2)}</pre>
            </Disclosure>
          </div>
        )}
        {!enabled ? (
          <Empty
            title={tr('Tool disabled')}
            detail={tr('Enable it in the Tool Library to run it.')}
          >
            <div className="empty-actions">
              <button onClick={() => workspace.openToolLibrary(pane.id)}>
                {tr('Open Tool Library')}
              </button>
            </div>
          </Empty>
        ) : stopped ? (
          <Empty title={tr('Canvas stopped')} detail={tr('Reload it to run the saved revision.')}>
            <div className="empty-actions">
              <button
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    setStopped(false);
                    setReload((value) => value + 1);
                  })
                }
              >
                {tr('Reload')}
              </button>
            </div>
          </Empty>
        ) : url ? (
          <iframe
            ref={iframe}
            inert={actionRun?.status === 'running'}
            title={document.title}
            src={url}
            sandbox="allow-scripts"
            allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"
            referrerPolicy="no-referrer"
          />
        ) : (
          <Loading label={tr('Loading canvas…')} />
        )}
      </div>
    </section>
  );
}
