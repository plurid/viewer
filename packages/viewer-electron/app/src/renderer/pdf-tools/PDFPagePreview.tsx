import { tr } from '@/domain/language/text';
import { useEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerURL from 'pdfjs-dist/build/pdf.worker.mjs?url';
import { Failure, Loading } from '@/renderer/ui/primitives';
import type { Resource } from '@/domain/contracts';
GlobalWorkerOptions.workerSrc = workerURL;

const slowNotice = tr('The page preview is taking longer than expected. Try again.');

/** One bounded page bitmap, one scoped resource. Switching pages cancels the old render;
 * switching sources releases even a resource that arrives after unmount. */
export function PDFPagePreview({
  file,
  page,
  rotate,
  resource: suppliedResource,
}: {
  file?: string;
  resource?: Resource;
  page: number;
  rotate: number;
}) {
  const [pdf, setPDF] = useState<PDFDocumentProxy>(),
    [error, setError] = useState(''),
    [attempt, setAttempt] = useState(0),
    [rendered, setRendered] = useState(false);
  const [bitmap, setBitmap] = useState<{ url: string; page: number; rotate: number }>();
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true,
      resource: string | undefined,
      task: ReturnType<typeof getDocument> | undefined;
    setPDF(undefined);
    setBitmap(undefined);
    setError('');
    setRendered(false);
    const timer = setTimeout(() => {
      if (live) setError(slowNotice);
    }, 15000);
    void (
      suppliedResource
        ? Promise.resolve(suppliedResource)
        : file
          ? window.viewer.resource(file)
          : Promise.reject(new Error(tr('Choose a PDF to preview.')))
    )
      .then(async (value) => {
        if (!live) {
          if (!suppliedResource) await window.viewer.release(value.id);
          return;
        }
        if (!suppliedResource) resource = value.id;
        const local = new URL('/pdfjs/', document.baseURI).href;
        task = getDocument({
          url: value.url,
          disableAutoFetch: true,
          disableStream: true,
          enableXfa: false,
          useSystemFonts: true,
          cMapUrl: local + 'cmaps/',
          cMapPacked: true,
          standardFontDataUrl: local + 'standard_fonts/',
          wasmUrl: local + 'wasm/',
        });
        task.onPassword = () => {
          if (live) setError(tr('Use an unlocked copy to edit PDF pages.'));
          void task?.destroy();
        };
        const loaded = await task.promise;
        if (live) {
          clearTimeout(timer);
          // a document that arrives after the notice takes the notice away
          setError((current) => (current === slowNotice ? '' : current));
          setPDF(loaded);
        }
      })
      .catch((reason) => {
        if (live) {
          clearTimeout(timer);
          setError(String(reason.message || reason));
        }
      });
    const off = window.viewer.onEvent((event) => {
      if (
        event.type === 'file-access' &&
        ((file ?? suppliedResource?.entry.path) === event.path ||
          (file ?? suppliedResource?.entry.path)?.startsWith(event.path.replace(/\/$/, '') + '/'))
      ) {
        setPDF(undefined);
        setError(tr('File access changed. Allow access again, then try again.'));
        void task?.destroy();
      }
    });
    return () => {
      live = false;
      clearTimeout(timer);
      off();
      void task?.destroy();
      if (resource) void window.viewer.release(resource).catch(() => {});
    };
  }, [file, suppliedResource, attempt]);
  useEffect(() => {
    if (!pdf || !canvas.current) return;
    let cancelled = false,
      task: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']> | undefined;
    setRendered(false);
    setBitmap(undefined);
    void pdf
      .getPage(page)
      .then(async (sheet) => {
        if (cancelled) return;
        const base = sheet.getViewport({ scale: 1, rotation: (sheet.rotate + rotate) % 360 });
        const viewport = sheet.getViewport({
          scale: Math.min(2, 1100 / base.width, 1400 / base.height),
          rotation: (sheet.rotate + rotate) % 360,
        });
        const target = canvas.current!;
        target.width = Math.ceil(viewport.width);
        target.height = Math.ceil(viewport.height);
        task = sheet.render({ canvas: target, viewport });
        await task.promise;
        if (!cancelled) {
          // A retained bitmap survives compositor invalidation when a modal's
          // theme or viewport changes. The scratch canvas never owns display.
          setBitmap({ url: target.toDataURL('image/png'), page, rotate });
        }
      })
      .catch((reason) => {
        if (!cancelled && reason.name !== 'RenderingCancelledException')
          setError(String(reason.message || reason));
      });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdf, page, rotate]);
  return (
    <div className="pdf-tools-page">
      <canvas ref={canvas} hidden />
      {bitmap && (
        <img
          src={bitmap.url}
          alt={tr('PDF page {page} preview', { page: bitmap.page })}
          data-pdf-page={bitmap.page}
          data-pdf-rotation={bitmap.rotate}
          hidden={!rendered || !!error}
          onLoad={() => setRendered(true)}
          onError={() => setError(tr("Viewer couldn't show this page. Try again."))}
        />
      )}
      {error ? (
        <Failure
          title={tr("Can't show this page")}
          detail={error}
          onRetry={() => setAttempt((value) => value + 1)}
        />
      ) : (
        !rendered && <Loading label={tr('Reading page…')} />
      )}
    </div>
  );
}
