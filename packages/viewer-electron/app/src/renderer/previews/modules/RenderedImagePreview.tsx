import { tr } from '@/domain/language/text';
import { previewProblem } from '@/renderer/previews/preview-problem';
import { useEffect, useState, useMemo } from 'react';
import type { Resource } from '@/domain/contracts';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { Loading } from '@/renderer/ui/primitives';
import { PreviewFailure } from '@/renderer/previews/PreviewFailure';
import ImagePreview from './ImagePreview';
import { PhotoCompanions } from '@/renderer/previews/images/PhotoCompanions';
import { Photoshop } from '@/renderer/previews/images/Photoshop';
import { pageNavigation } from '@/renderer/previews/page-controls';
import { cameraRawFormats, isTIFF, maxImagePages } from '@/domain/previews/images/rendered';
import { PreviewToolbar, usePreviewCommands } from '@/renderer/previews/controls';
import { usePreviewState } from '@/renderer/previews/state';

/** Every rendered image uses a cancellable private decoder. */
export default function RenderedImagePreview(context: PreviewContext) {
  const image = <RenderedPicture key={context.resource.id} {...context} />;
  return context.resource.entry.extension === 'psd' ? (
    <Photoshop key={context.resource.id} context={context}>
      {image}
    </Photoshop>
  ) : (
    image
  );
}

function RenderedPicture(context: PreviewContext) {
  const { resource, services } = context;
  const [rendered, setRendered] = useState<Resource>();
  const paged = isTIFF(resource.entry.extension);
  const [stored, setPage] = usePreviewState(context, 'image.page', 1);
  const page =
    paged && Number.isInteger(stored) && stored > 0 && stored <= maxImagePages ? stored : 1;
  const [pages, setPages] = useState(0);
  const part = context.evidence?.anchor.kind === 'image' ? context.evidence.anchor.part : undefined;
  useEffect(() => {
    if (paged && part?.kind === 'page') setPage(part.index);
  }, [paged, part, setPage]);
  usePreviewCommands(
    context,
    useMemo(
      () =>
        pages > 1
          ? [
              {
                id: 'tiff-previous',
                label: tr('Previous TIFF Page'),
                aliases: ['pp'],
                available: page > 1,
                run: () => setPage(page - 1),
              },
              {
                id: 'tiff-next',
                label: tr('Next TIFF Page'),
                aliases: ['np'],
                available: page < pages,
                run: () => setPage(page + 1),
              },
            ]
          : [],
      [pages, page, setPage],
    ),
  );
  const [error, setError] = useState('');
  const raw = cameraRawFormats.includes(resource.entry.extension);
  const [mode, setMode] = usePreviewState<'camera' | 'raw'>(context, 'raw.mode', 'camera');
  useEffect(() => {
    let live = true,
      owned: Resource | undefined;
    setRendered(undefined);
    setError('');
    const requestID = crypto.randomUUID();
    void services
      .rendition(
        resource.id,
        paged ? { requestID, mode: 'page', page } : { requestID, mode: raw ? mode : 'camera' },
      )
      .then((value) => {
        if (!live) {
          void services.release(value.id);
          return;
        }
        owned = value;
        setRendered(value);
        setPages(value.derivation?.pages ?? 1);
      })
      .catch((value: Error) => {
        if (live)
          setError(previewProblem(value, tr("Viewer couldn't read the image data in this file.")));
      });
    return () => {
      live = false;
      void services.cancelDocument(resource.id, requestID);
      if (owned) void services.release(owned.id);
    };
  }, [resource.id, services, raw, mode, paged, page]);
  const loadLabel = raw
    ? mode === 'camera'
      ? tr('Reading camera preview…')
      : tr('Rendering RAW…')
    : tr('Rendering preview…');
  return (
    <div className="rendered-image-viewer">
      {paged && pages > 1 && (
        <PreviewToolbar context={context}>
          {pageNavigation({ id: 'tiff', page, pages, setPage })}
        </PreviewToolbar>
      )}
      {raw && rendered && (
        <PreviewToolbar context={context}>
          <span className="muted">
            {rendered.derivation?.kind === 'camera'
              ? tr('Camera preview')
              : tr('RAW rendition · half-size')}
          </span>
          <button
            aria-pressed={mode === 'raw'}
            onClick={() => setMode(mode === 'raw' ? 'camera' : 'raw')}
          >
            {mode === 'raw' ? tr('Use Camera Preview') : tr('Render RAW')}
          </button>
        </PreviewToolbar>
      )}
      {error ? (
        <PreviewFailure
          context={context}
          icon="warning"
          title={tr("Can't show this image")}
          detail={error}
        >
          {raw && mode === 'raw' && (
            <button onClick={() => setMode('camera')}>{tr('Use Camera Preview')}</button>
          )}
          {paged && page !== 1 && (
            <button onClick={() => setPage(1)}>{tr('Show First Page')}</button>
          )}
        </PreviewFailure>
      ) : !rendered ? (
        <Loading label={loadLabel} />
      ) : (
        <ImagePreview
          key={rendered.id}
          {...context}
          editImage={undefined}
          optimize={undefined}
          imagePart={paged && pages > 1 ? { kind: 'page', index: page } : undefined}
          partLabel={
            paged && pages > 1 ? tr('Page {page} of {total}', { page, total: pages }) : undefined
          }
          resource={{ ...rendered, entry: { ...rendered.entry, name: resource.entry.name } }}
        />
      )}
      <PhotoCompanions context={context} />
    </div>
  );
}
