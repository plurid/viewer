import { tr, currentLanguage } from '@/domain/language/text';
import { restoreReaderError } from '@/domain/previews/reader-problem';
import { previewProblem } from '@/renderer/previews/preview-problem';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PreviewToolbar, usePreviewCommands } from '@/renderer/previews/controls';
import { usePreviewState } from '@/renderer/previews/state';
import { usePreviewScroll } from '@/renderer/previews/scroll';
import { pdfCanvasRatio, pdfScale, pdfZoom, type PDFZoom } from '@/renderer/previews/pdf-viewport';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { IconButton, Loading } from '@/renderer/ui/primitives';
import { PreviewFailure } from '@/renderer/previews/PreviewFailure';
import { plural } from '@/domain/plural';
import { pageControls } from '@/renderer/previews/page-controls';
import { cssDPI, type DjVuReply, type DjVuRequest } from '@/renderer/previews/djvu/protocol';

type Unsent = {
  [K in DjVuRequest['kind']]: Omit<Extract<DjVuRequest, { kind: K }>, 'id'>;
}[DjVuRequest['kind']];
interface DjVuClient {
  ask(request: Unsent): Promise<DjVuReply>;
  close(): void;
}
/** A decoding worker per preview; closing the preview terminates it with its document. */
function connect(): DjVuClient {
  const worker = new Worker(new URL('../djvu/djvu.worker.ts', import.meta.url), {
    type: 'module',
    name: currentLanguage(),
  });
  const pending = new Map<
    number,
    { resolve(reply: DjVuReply): void; reject(error: Error): void }
  >();
  let next = 0;
  const failAll = (message: string) => {
    for (const waiting of pending.values()) waiting.reject(new Error(message));
    pending.clear();
  };
  worker.onmessage = ({ data }: MessageEvent<DjVuReply>) => {
    const waiting = pending.get(data.id);
    if (!waiting) return;
    pending.delete(data.id);
    if (data.kind === 'error') waiting.reject(restoreReaderError(data.message, data));
    else waiting.resolve(data);
  };
  worker.onerror = (event) => failAll(event.message || tr('The DjVu decoder stopped.'));
  return {
    ask: (request) =>
      new Promise((resolve, reject) => {
        const id = ++next;
        pending.set(id, { resolve, reject });
        worker.postMessage({ ...request, id });
      }),
    close: () => {
      worker.terminate();
      failAll(tr('The preview closed.'));
    },
  };
}

export default function DjVuPreview(context: PreviewContext) {
  const { resource, signal, active } = context;
  const [pages, setPages] = useState(0);
  const [page, setPage] = usePreviewState(context, 'djvu.page', 1);
  const [savedZoom, setZoom] = usePreviewState<PDFZoom>(context, 'djvu.view', 'page');
  const zoom = pdfZoom(savedZoom);
  const [scale, setScale] = useState(1);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [matches, setMatches] = useState<number[]>([]);
  const [searching, setSearching] = useState(false);
  const [client, setClient] = useState<DjVuClient>();
  const texts = useRef(new Map<number, string>());
  const canvas = useRef<HTMLCanvasElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [renderedPage, setRenderedPage] = useState('');
  const section = `${page}:${zoom}`;
  usePreviewScroll(context.state, scroll, 'djvu', { ready: renderedPage === section, section });
  const searchInput = useRef<HTMLInputElement>(null);
  const [available, setAvailable] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const connection = connect();
    texts.current = new Map();
    setPages(0);
    setError('');
    setClient(connection);
    void connection
      .ask({ kind: 'open', url: resource.url })
      .then((reply) => {
        if (reply.kind === 'opened' && !signal.aborted) setPages(reply.pages);
      })
      .catch((value: Error) => {
        if (!signal.aborted)
          setError(previewProblem(value, tr("Viewer couldn't read this DjVu page.")));
      });
    return () => connection.close();
  }, [resource.url, signal]);
  useEffect(() => {
    if (searchOpen) searchInput.current?.focus();
  }, [searchOpen]);
  useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setAvailable((before) =>
        before.width === width && before.height === height ? before : { width, height },
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [pages]);
  useEffect(() => {
    if (pages && page > pages) setPage(pages);
  }, [pages, page, setPage]);
  useEffect(() => {
    if (!client || !pages || !active || available.width <= 0 || available.height <= 0) return;
    let cancelled = false;
    void (async () => {
      const size = await client.ask({ kind: 'size', page });
      if (cancelled || size.kind !== 'size') return;
      const nextScale = pdfScale(size, available, zoom);
      const viewport = { width: size.width * nextScale, height: size.height * nextScale };
      // The same density and pixel limits as PDF pages.
      const ratio = pdfCanvasRatio(viewport, devicePixelRatio);
      const rendered = await client.ask({ kind: 'render', page, dpi: cssDPI * nextScale * ratio });
      const target = canvas.current;
      if (cancelled || rendered.kind !== 'rendered' || !target) return;
      setScale(nextScale);
      target.width = rendered.width;
      target.height = rendered.height;
      target.style.width = `${rendered.width / ratio}px`;
      target.style.height = `${rendered.height / ratio}px`;
      target
        .getContext('2d')
        ?.putImageData(
          new ImageData(new Uint8ClampedArray(rendered.pixels), rendered.width, rendered.height),
          0,
          0,
        );
      setRenderedPage(`${page}:${zoom}`);
    })().catch((value: Error) => {
      if (!cancelled) setError(previewProblem(value, tr("Viewer couldn't read this DjVu page.")));
    });
    return () => {
      cancelled = true;
    };
  }, [client, pages, page, zoom, available, active]);
  useEffect(() => {
    if (!client || !pages || !query.trim()) {
      setMatches([]);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      void (async () => {
        const found: number[] = [];
        const needle = query.toLocaleLowerCase();
        for (let index = 1; index <= Math.min(pages, 2000); index++) {
          if (cancelled || signal.aborted) return;
          let text = texts.current.get(index);
          if (text === undefined) {
            const reply = await client.ask({ kind: 'text', page: index });
            text = reply.kind === 'text' ? reply.text.toLocaleLowerCase() : '';
            texts.current.set(index, text);
          }
          if (text.includes(needle)) found.push(index);
        }
        if (cancelled) return;
        setMatches(found);
        const [first] = found;
        if (first) setPage(first);
        setSearching(false);
      })().catch((value: Error) => {
        if (cancelled) return;
        setError(previewProblem(value, tr("Viewer couldn't read this DjVu page.")));
        setSearching(false);
      });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      setSearching(false);
    };
  }, [client, pages, query, signal, setPage]);
  usePreviewCommands(
    context,
    useMemo(
      () => [
        {
          id: 'djvu-next',
          label: 'Next DjVu Page',
          aliases: ['np'],
          available: page < pages,
          run: () => setPage((value) => value + 1),
        },
        {
          id: 'djvu-previous',
          label: 'Previous DjVu Page',
          aliases: ['pp'],
          available: page > 1 && pages > 0,
          run: () => setPage((value) => value - 1),
        },
        {
          id: 'djvu-search',
          label: 'Find in DjVu…',
          aliases: ['search djvu text'],
          primary: true,
          available: pages > 0,
          run: () => setSearchOpen(true),
        },
        {
          id: 'djvu-fit-page',
          label: 'Fit DjVu Page',
          available: pages > 0,
          run: () => setZoom('page'),
        },
        {
          id: 'djvu-fit-width',
          label: 'Fit DjVu Width',
          available: pages > 0,
          run: () => setZoom('width'),
        },
        {
          id: 'zoom-in',
          icon: 'zoom-in',
          label: 'Zoom In',
          available: pages > 0 && scale < 4,
          run: () => setZoom(Math.min(4, Math.max(0.1, Math.round(scale * 1.25 * 100) / 100))),
        },
        {
          id: 'zoom-out',
          icon: 'zoom-out',
          label: 'Zoom Out',
          available: pages > 0 && scale > 0.1,
          run: () => setZoom(Math.max(0.1, Math.min(4, Math.round((scale / 1.25) * 100) / 100))),
        },
      ],
      [page, pages, scale, setPage, setZoom],
    ),
  );
  if (error)
    return (
      <PreviewFailure
        context={context}
        icon="file"
        title={tr("Can't show this DjVu document")}
        detail={error}
      />
    );
  if (!pages) return <Loading label={tr('Opening DjVu document…')} />;
  return (
    <div className="pdf-viewer djvu-viewer">
      <PreviewToolbar context={context}>
        {pageControls({ name: 'DjVu', page, pages: pages, setPage, zoom, setZoom })}
        <IconButton icon="search" label={tr('Find')} onClick={() => setSearchOpen(true)} />
      </PreviewToolbar>
      {searchOpen && (
        <div className="search-row">
          <input
            ref={searchInput}
            aria-label={tr('Find text')}
            placeholder={tr('Find')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              // Return goes to the next page with a match, ⇧Return to the one before; Esc closes
              // the row and nothing else, not the Quick Look around it
              if (event.key === 'Enter' && matches.length) {
                event.preventDefault();
                const ahead = event.shiftKey
                  ? matches.findLast((index) => index < page)
                  : matches.find((index) => index > page);
                setPage(ahead ?? (event.shiftKey ? matches.at(-1)! : matches[0]!));
              } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                setSearchOpen(false);
                setQuery('');
              }
            }}
          />
          <IconButton
            icon="close"
            label={tr('Close find')}
            onClick={() => {
              setSearchOpen(false);
              setQuery('');
            }}
          />
        </div>
      )}
      {query && (
        <div className="pdf-search-results">
          {searching
            ? tr('Searching…')
            : pages > 2000
              ? matches.length
                ? tr('Found on {count} in the first 2,000 pages', {
                    count: plural(matches.length, 'page'),
                  })
                : tr('Not found in the first 2,000 pages')
              : matches.length
                ? tr('Found on {count}', { count: plural(matches.length, 'page') })
                : tr('Not found')}
          {matches.slice(0, 100).map((index) => (
            <button
              className={page === index ? 'selected' : ''}
              key={index}
              onClick={() => setPage(index)}
            >
              {index}
            </button>
          ))}
        </div>
      )}
      <div className="pdf-scroll" ref={scroll}>
        <div className="pdf-sheet">
          <canvas ref={canvas} />
        </div>
      </div>
    </div>
  );
}
