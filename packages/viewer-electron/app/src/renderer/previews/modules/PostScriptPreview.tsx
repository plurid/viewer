import { measured, tr, trMessage } from '@/domain/language/text';
import { previewProblem } from '@/renderer/previews/preview-problem';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Resource } from '@/domain/contracts';
import type {
  GhostscriptStatus,
  PostScriptInspection,
  PostScriptMetadata,
} from '@/domain/previews/documents/postscript';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { epsCropMessage } from '@/domain/previews/documents/postscript';
import { HexView } from '@/renderer/previews/HexView';
import { Loading } from '@/renderer/ui/primitives';
import TextPreview from './TextPreview';
import ImagePreview from './ImagePreview';
import PDFPreview from './PDFPreview';
import './postscript.css';

type PostScriptView = 'source' | 'embedded' | 'pages';
type RenderState = 'idle' | 'running' | 'finished';
const unknown = tr('Unknown');
const number = (value: number) => String(Math.round(value * 100) / 100);
const sizeText = (size: PostScriptMetadata['size']) =>
  size
    ? measured(
        `${number(size.width)} × ${number(size.height)} pt (${number((size.width * 25.4) / 72)} × ${number((size.height * 25.4) / 72)} mm)`,
      )
    : unknown;

export default function PostScriptPreview(context: PreviewContext) {
  const { resource, services, signal } = context;
  const [document, setDocument] = useState<PostScriptInspection>();
  const [error, setError] = useState('');
  const [status, setStatus] = useState<GhostscriptStatus>({ kind: 'missing' });
  const [view, setView] = useState<PostScriptView>('source');
  const [renderState, setRenderState] = useState<RenderState>('idle');
  const [message, setMessage] = useState('');
  const [rendered, setRendered] = useState<Resource>();
  const request = useRef<string | undefined>(undefined);
  const owned = useRef<Resource | undefined>(undefined);
  const mounted = useRef(true);
  // Render Pages goes once the pages are ready; a keyboard on it moves on to the Pages view
  const renderButton = useRef<HTMLButtonElement>(null);
  const pagesButton = useRef<HTMLButtonElement>(null);
  const focusPages = useRef(false);
  useEffect(() => {
    if (renderState !== 'finished' || !focusPages.current) return;
    focusPages.current = false;
    pagesButton.current?.focus();
  }, [renderState]);

  useEffect(() => {
    mounted.current = true;
    let live = true;
    let preview: Resource | undefined;
    const requestID = crypto.randomUUID();
    setDocument(undefined);
    setError('');
    setMessage('');
    setRendered(undefined);
    setRenderState('idle');
    if (!services.inspectPostscript) {
      setError(tr("Viewer can't read PostScript here."));
      return;
    }
    void services
      .inspectPostscript(resource.id, requestID)
      .then((value) => {
        if (!live || signal.aborted) {
          if (value.preview) void services.release(value.preview.id);
          return;
        }
        preview = value.preview;
        setDocument(value);
        setView(value.preview ? 'embedded' : 'source');
      })
      .catch((value: unknown) => {
        if (live && !signal.aborted)
          setError(
            previewProblem(
              value,
              tr("Viewer couldn't read this PostScript file. Its bytes are shown below."),
            ),
          );
      });
    void services
      .postscriptStatus?.()
      .then((value) => {
        if (live && !signal.aborted) setStatus(value);
      })
      .catch(() => {});
    const cancel = () => {
      if (request.current) void services.cancelDocument(resource.id, request.current);
      request.current = undefined;
    };
    signal.addEventListener('abort', cancel, { once: true });
    return () => {
      mounted.current = false;
      live = false;
      signal.removeEventListener('abort', cancel);
      cancel();
      void services.cancelDocument(resource.id, requestID);
      if (preview) void services.release(preview.id);
      if (owned.current) void services.release(owned.current.id);
      owned.current = undefined;
    };
  }, [resource.id, services, signal]);

  const sourceServices = useMemo(
    () => ({
      ...services,
      read: async () => document!.source,
    }),
    [services, document],
  );

  const render = async () => {
    if (
      request.current ||
      signal.aborted ||
      !services.renderPostscript ||
      status.kind !== 'found' ||
      !document ||
      document.pdf
    )
      return;
    const requestID = crypto.randomUUID();
    request.current = requestID;
    setRenderState('running');
    setMessage(tr('Rendering pages with Ghostscript…'));
    try {
      const value = await services.renderPostscript(resource.id, requestID);
      if (request.current !== requestID || signal.aborted) {
        void services.release(value.id);
        return;
      }
      owned.current = value;
      setRendered(value);
      setView('pages');
      focusPages.current = globalThis.document.activeElement === renderButton.current;
      setRenderState('finished');
      setMessage(
        tr('Pages rendered with {value}.', {
          value: value.derivation?.decoder ?? tr('Ghostscript'),
        }),
      );
    } catch (value) {
      if (!mounted.current || signal.aborted) return;
      const detail = previewProblem(value, tr("Viewer couldn't render the pages in this file."));
      const canceledError =
        detail === tr('PostScript rendering was canceled.') ||
        detail === tr('Reading the page was canceled.');
      if (request.current === requestID) {
        setMessage(detail);
        setRenderState('idle');
      } else if (!request.current && !canceledError) {
        setMessage(detail);
      }
    } finally {
      if (request.current === requestID) request.current = undefined;
    }
  };

  const cancel = () => {
    const requestID = request.current;
    request.current = undefined;
    if (requestID) void services.cancelDocument(resource.id, requestID);
    setRenderState('idle');
    setMessage(tr('Rendering canceled.'));
  };

  if (error)
    return (
      <div className="postscript-viewer">
        <p className="inline-warning" role="status">
          {trMessage(error)}
        </p>
        <HexView context={context} />
      </div>
    );
  if (!document) return <Loading label={tr('Reading document comments…')} />;
  if (document.pdf)
    return (
      <div className="postscript-viewer">
        <p className="postscript-caption">{tr('Illustrator file with a PDF inside.')}</p>
        <PDFPreview
          {...context}
          editing={undefined}
          editPDF={undefined}
          optimize={undefined}
          printable={false}
        />
      </div>
    );
  const metadata = document.metadata;
  const facts = [
    [tr('Title'), metadata.title ?? unknown],
    [tr('Creator'), metadata.creator ?? unknown],
    [tr('Creation date'), metadata.creationDate ?? unknown],
    [tr('Page count'), metadata.pages ?? unknown],
    [
      metadata.size ? tr(metadata.size.kind) : tr('Page or bounding-box size'),
      sizeText(metadata.size),
    ],
    [tr('Language level'), metadata.languageLevel ?? unknown],
  ];
  return (
    <div className="postscript-viewer">
      <section className="postscript-description" aria-label={tr('PostScript document details')}>
        <strong>{tr(document.kind)}</strong>
        <details open>
          <summary>{tr('Document comments')}</summary>
          <dl className="inspection-facts">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {document.limited && (
            <p className="muted">{tr('Some comments were too far into the file to read.')}</p>
          )}
        </details>
        <div className="empty-actions">
          <button aria-pressed={view === 'source'} onClick={() => setView('source')}>
            {tr('Source')}
          </button>
          {document.preview && (
            <button aria-pressed={view === 'embedded'} onClick={() => setView('embedded')}>
              {tr('Embedded Preview')}
            </button>
          )}
          {renderState === 'finished' && rendered && (
            <button
              ref={pagesButton}
              aria-pressed={view === 'pages'}
              onClick={() => setView('pages')}
            >
              {tr('Pages')}
            </button>
          )}
          {/* the view buttons keep their names; rendering is its own action */}
          {status.kind === 'found' && services.renderPostscript && renderState !== 'finished' && (
            <button
              ref={renderButton}
              onClick={() => (renderState === 'running' ? cancel() : void render())}
            >
              {renderState === 'running' ? tr('Cancel Rendering') : tr('Render Pages')}
            </button>
          )}
        </div>
        {document.previewMessage && <p className="muted">{trMessage(document.previewMessage)}</p>}
        {document.epsCrop === 'page' && <p className="muted">{trMessage(epsCropMessage)}</p>}
        {document.wmf && (
          <p className="muted">
            {tr("This file's preview picture is a WMF, which Viewer doesn't show.")}
          </p>
        )}
        {status.kind === 'missing' && (
          <p className="muted">
            {tr('Install Ghostscript (brew install ghostscript) to show the pages.')}
          </p>
        )}
        {status.kind === 'failed' && (
          <p className="muted">{tr("Viewer couldn't check for Ghostscript.")}</p>
        )}
        {status.kind === 'store' && (
          <p className="muted">
            {tr("The App Store edition can't render pages with Ghostscript.")}
          </p>
        )}
        {message && <p role="status">{trMessage(message)}</p>}
      </section>
      {view === 'embedded' && document.preview ? (
        <>
          <p className="postscript-caption">
            {tr('Embedded EPS preview; this is the picture saved in the file.')}
          </p>
          <ImagePreview
            {...context}
            resource={document.preview}
            editing={undefined}
            editImage={undefined}
            optimize={undefined}
          />
        </>
      ) : view === 'pages' && rendered ? (
        <PDFPreview
          {...context}
          resource={rendered}
          printable={false}
          editing={undefined}
          editPDF={undefined}
          optimize={undefined}
        />
      ) : (
        <TextPreview {...context} services={sourceServices} editing={undefined} />
      )}
    </div>
  );
}
