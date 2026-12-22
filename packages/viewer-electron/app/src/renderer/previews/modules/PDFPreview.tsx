import { tr } from '@/domain/language/text';
import { previewProblem } from '@/renderer/previews/preview-problem';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  AnnotationMode,
  PasswordResponses,
  PixelsPerInch,
  TextLayer,
  type PDFDocumentProxy,
} from 'pdfjs-dist';
import { Research, type RenderedText } from '@/renderer/previews/pdf/Research';
import { loadPDF } from '@/renderer/previews/pdf/paper-info';
import { FillBar, firstFillStyle } from '@/renderer/previews/pdf/FillBar';
import { FillLayer, type FillStyle, type FillTool } from '@/renderer/previews/pdf/FillLayer';
import { keptSignature } from '@/renderer/previews/pdf/fill-drafts';
import { placedSignature, type ScreenBox } from '@/renderer/previews/pdf/fill-geometry';
import { SignaturePad } from '@/renderer/previews/pdf/SignaturePad';
import { useFill, type ShownPage } from '@/renderer/previews/pdf/useFill';
import {
  PreviewToolbar,
  usePreviewCommands,
  useSelectionReader,
} from '@/renderer/previews/controls';
import { headerItem } from '@/renderer/workspace/header-overflow';
import { usePreviewState } from '@/renderer/previews/state';
import { usePreviewScroll } from '@/renderer/previews/scroll';
import { pdfCanvasRatio, pdfScale, pdfZoom, type PDFZoom } from '@/renderer/previews/pdf-viewport';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { Empty, IconButton, Loading } from '@/renderer/ui/primitives';
import { PreviewFailure } from '@/renderer/previews/PreviewFailure';
import { plural } from '@/domain/plural';
import { pageControls } from '@/renderer/previews/page-controls';
import { getState, report } from '@/renderer/state/store';
import { PDFOutline, PDFThumbnails } from '@/renderer/previews/pdf/PDFSidebar';
import { EvidenceOverlay } from '@/renderer/previews/EvidenceOverlay';
import { darkSheetStyle, drawPage, type PageDrawing } from '@/renderer/previews/pdf/darken';
import { outlinesBounds, regionScale } from '@/domain/files/regions';
import type { EvidenceNavigation } from '@/domain/files/inspection';

type PDFSidebar = 'none' | 'pages' | 'outline' | 'research';

/** `onPaint` follows each painted page: the Office layout holds a picture of its first page until
 * then, so nothing blank shows between them. */
export default function PDFPreview(
  context: PreviewContext & { onPaint?(): void; printable?: boolean },
) {
  const { resource, signal, active, pages } = context;
  const painted = useEffectEvent(() => context.onPaint?.());
  const [pdf, setPDF] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = usePreviewState(context, 'pdf.page', 1);
  const pageText = useRef(new WeakMap<object, Map<number, string>>());
  // The old pdf.zoom value was width-relative, even though its label said 100%.
  const [savedZoom, setZoom] = usePreviewState<PDFZoom>(context, 'pdf.view', 'page');
  const zoom = pdfZoom(savedZoom);
  const [scale, setScale] = useState(1);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [layerText, setLayerText] = useState<RenderedText>();
  const research =
    !!context.relationships &&
    context.printable !== false &&
    !resource.derivation &&
    resource.entry.kind === 'file' &&
    resource.entry.extension.toLowerCase() === 'pdf';
  const [sidebar, setSidebar] = usePreviewState<PDFSidebar>(context, 'pdf.sidebar', 'none');
  // The password lives only in this view's memory; it is never saved with preview state.
  const password = useRef('');
  const [unlock, setUnlock] = useState<{ update(password: string): void; incorrect: boolean }>();
  const [entered, setEntered] = useState('');
  const anchor = context.evidence?.anchor.kind === 'pdf' ? context.evidence.anchor : undefined;
  // The quote searched for the evidence lists its matching pages; its first match must never
  // move the anchored page. Only a query the reader types does.
  const anchoredQuery = useRef<string | undefined>(undefined);
  useEffect(() => {
    const evidence = context.evidence;
    if (evidence?.anchor.kind !== 'pdf') return;
    setPage(evidence.anchor.page);
    if (evidence.anchor.zoom !== undefined) setZoom(evidence.anchor.zoom);
    const quote = evidence.anchor.search === false ? '' : evidence.quote.slice(0, 150);
    anchoredQuery.current = quote;
    setQuery(quote);
  }, [context.evidence, setPage, setZoom]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [shown, setShown] = useState<ShownPage>();
  const fill = useFill(context, pdf, shown, () => setSearchOpen(true));
  const filling = fill.open;
  const [tool, setTool] = useState<FillTool>('select');
  const [fillStyle, setFillStyle] = useState<FillStyle>(firstFillStyle);
  const [selected, setSelected] = useState<string>();
  /** The signature pad is open, for a box on the page or for the middle of the view. */
  const [signing, setSigning] = useState<{ box?: ScreenBox }>();
  // a page is filled in as it is printed: its marks have the colours the copy has
  const dark = filling ? undefined : pages?.dark;
  const searchInput = useRef<HTMLInputElement>(null);
  const viewer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (searchOpen) searchInput.current?.focus();
  }, [searchOpen]);
  const [matches, setMatches] = useState<number[]>([]);
  const [searching, setSearching] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  /** The last draw on the canvas, settled or cancelled: pdf.js holds the canvas until it settles. */
  const drawing = useRef<Promise<unknown>>(Promise.resolve());
  const text = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [laidOut, setLaidOut] = useState('');
  useSelectionReader(() =>
    canvas.current
      ? {
          name: 'PDF page ' + page,
          text: tr('Page ') + page + ' · Zoom ' + zoom,
          anchor: { kind: 'pdf', page, zoom, search: false },
          target: canvas.current.getBoundingClientRect(),
        }
      : undefined,
  );
  const section = `${page}:${zoom}`;
  usePreviewScroll(context.state, scroll, 'pdf', {
    ready: laidOut === section,
    section,
    restore: !context.evidence,
  });
  const [available, setAvailable] = useState({ width: 0, height: 0 });
  // A region without a zoom of its own is enlarged to fill most of the view, once per evidence.
  const [regionFitted, setRegionFitted] = useState<EvidenceNavigation>();
  useEffect(() => {
    const evidence = context.evidence;
    const outlined =
      evidence?.anchor.kind === 'pdf'
        ? outlinesBounds(evidence.anchor.region, evidence.anchor.marks)
        : undefined;
    if (
      !pdf ||
      evidence?.anchor.kind !== 'pdf' ||
      !outlined ||
      evidence.anchor.zoom !== undefined ||
      regionFitted === evidence ||
      available.width <= 0 ||
      available.height <= 0
    )
      return;
    const { page: number } = evidence.anchor;
    let live = true;
    void pdf
      .getPage(Math.min(number, pdf.numPages))
      .then((sheet) => {
        if (!live) return;
        const size = sheet.getViewport({ scale: PixelsPerInch.PDF_TO_CSS_UNITS });
        setZoom(pdfZoom(regionScale(outlined, size, available, pdfScale(size, available, 'page'))));
        setRegionFitted(evidence);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [pdf, context.evidence, available, regionFitted, setZoom]);
  // Then the region is scrolled to the middle of the view, once its page is laid out at that zoom.
  const centred = useRef<EvidenceNavigation | undefined>(undefined);
  useEffect(() => {
    const evidence = context.evidence;
    const element = scroll.current;
    const sheet = element?.querySelector<HTMLElement>('.pdf-sheet');
    const box = anchor && outlinesBounds(anchor.region, anchor.marks);
    if (
      !element ||
      !sheet ||
      !evidence ||
      !anchor ||
      !box ||
      centred.current === evidence ||
      laidOut !== section ||
      page !== anchor.page ||
      (anchor.zoom === undefined && regionFitted !== evidence)
    )
      return;
    centred.current = evidence;
    element.scrollLeft = Math.max(
      0,
      sheet.offsetLeft + (box.x + box.width / 2) * sheet.offsetWidth - element.clientWidth / 2,
    );
    element.scrollTop = Math.max(
      0,
      sheet.offsetTop + (box.y + box.height / 2) * sheet.offsetHeight - element.clientHeight / 2,
    );
  }, [context.evidence, anchor, laidOut, section, page, regionFitted]);
  useEffect(() => {
    // a large PDF on a server is read only in the ranges its pages need
    const task = loadPDF(
      resource.url,
      resource.ranged
        ? {
            size: resource.entry.size,
            failed: (error) => {
              if (!signal.aborted)
                setError(previewProblem(error, tr("Viewer couldn't read this PDF page.")));
            },
          }
        : undefined,
    );
    password.current = '';
    setUnlock(undefined);
    task.onPassword = (update: (password: string) => void, reason: number) => {
      if (signal.aborted) return;
      setEntered('');
      setUnlock({ update, incorrect: reason === PasswordResponses.INCORRECT_PASSWORD });
    };
    void task.promise
      .then((document) => {
        if (signal.aborted) return;
        setUnlock(undefined);
        setPDF(document);
      })
      .catch((error) => {
        if (!signal.aborted)
          setError(previewProblem(error, tr("Viewer couldn't read this PDF page.")));
      });
    return () => {
      void task.destroy();
    };
  }, [resource.url, resource.ranged, resource.entry.size, signal]);
  useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      // ResizeObserver's content box already excludes padding and scrollbars.
      const { width, height } = entry.contentRect;
      setAvailable((before) =>
        before.width === width && before.height === height ? before : { width, height },
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [pdf]);
  useEffect(() => {
    if (pdf && page > pdf.numPages) setPage(pdf.numPages);
  }, [pdf, page, setPage]);
  useEffect(() => {
    if (
      !pdf ||
      !active ||
      !canvas.current ||
      !text.current ||
      available.width <= 0 ||
      available.height <= 0
    )
      return;
    let cancelled = false;
    let render: PageDrawing | undefined;
    let layer: TextLayer | undefined;
    void pdf
      .getPage(page)
      .then(async (sheet) => {
        if (cancelled) return;
        // a zoom or resize mid-draw cancels it, and pdf.js lets go of the canvas only once the
        // cancelled draw settles; drawing before then fails
        await drawing.current;
        if (cancelled) return;
        const initial = sheet.getViewport({ scale: PixelsPerInch.PDF_TO_CSS_UNITS });
        const nextScale = pdfScale(initial, available, zoom);
        const viewport = sheet.getViewport({
          scale: nextScale * PixelsPerInch.PDF_TO_CSS_UNITS,
        });
        setScale(nextScale);
        const target = canvas.current!;
        const container = text.current!;
        const ratio = pdfCanvasRatio(viewport, devicePixelRatio);
        target.width = Math.ceil(viewport.width * ratio);
        target.height = Math.ceil(viewport.height * ratio);
        target.style.width = `${viewport.width}px`;
        target.style.height = `${viewport.height}px`;
        container.replaceChildren();
        container.style.width = `${viewport.width}px`;
        container.style.height = `${viewport.height}px`;
        container.style.setProperty('--scale-factor', String(viewport.scale));
        container.style.setProperty('--total-scale-factor', String(viewport.scale));
        // Scroll restoration needs page geometry. Waiting for the text layer
        // can reset a scroll the reader already made while the page appeared;
        // so can restoring in a later task than the one that sized the page.
        flushSync(() => {
          setLaidOut(`${page}:${zoom}`);
          setShown({ page, viewport });
        });
        render = drawPage(
          sheet,
          target,
          {
            viewport,
            transform: [ratio, 0, 0, ratio, 0, 0],
            // the fields' own text would show under what is typed in them
            ...(filling ? { annotationMode: AnnotationMode.ENABLE_FORMS } : {}),
          },
          dark,
        );
        drawing.current = render.promise.catch(() => {});
        await render.promise;
        if (cancelled) return;
        painted();
        const textContentSource = await sheet.getTextContent();
        if (cancelled) return;
        layer = new TextLayer({
          textContentSource,
          container,
          viewport,
        });
        await layer.render();
        if (!cancelled) setLayerText({ element: container, page });
      })
      .catch((error) => {
        if (!cancelled && error.name !== 'RenderingCancelledException')
          setError(previewProblem(error, tr("Viewer couldn't read this PDF page.")));
      });
    return () => {
      cancelled = true;
      render?.cancel();
      layer?.cancel();
    };
  }, [pdf, page, zoom, available, active, dark, filling]);
  useEffect(() => {
    if (!pdf || !query.trim()) {
      setMatches([]);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      void (async () => {
        const found: number[] = [];
        // Page text is extracted once per document; later queries reuse it.
        let pages = pageText.current.get(pdf);
        if (!pages) pageText.current.set(pdf, (pages = new Map()));
        for (let index = 1; index <= Math.min(pdf.numPages, 1000); index++) {
          if (cancelled || signal.aborted) return;
          let text = pages.get(index);
          if (text === undefined) {
            const sheet = await pdf.getPage(index);
            const content = await sheet.getTextContent();
            text = content.items
              .map((item) => ('str' in item ? item.str : ''))
              .join(' ')
              .toLocaleLowerCase();
            sheet.cleanup();
            pages.set(index, text);
          }
          if (text.includes(query.toLocaleLowerCase())) found.push(index);
        }
        if (!cancelled) {
          setMatches(found);
          const [first] = found;
          if (first && query !== anchoredQuery.current) setPage(first);
          setSearching(false);
        }
      })().catch((error) => {
        if (!cancelled) {
          setError(previewProblem(error, tr("Viewer couldn't read this PDF page.")));
          setSearching(false);
        }
      });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      setSearching(false);
    };
  }, [pdf, query, signal, setPage]);
  const printable =
    context.printable !== false &&
    Boolean(context.openInApp) &&
    /\.pdf$/i.test(resource.entry.path) &&
    getState().bootstrap.platform === 'darwin' &&
    resource.derivation?.kind !== 'office';
  const print = useMemo(
    () => () => {
      void window.viewer.printPDF(resource.id, password.current || undefined).catch(report);
    },
    [resource.id],
  );
  const { draft, start: startFilling, done: doneFilling } = fill;
  const placeSignature = (box: ScreenBox | undefined) => {
    const signature = keptSignature();
    const view = scroll.current;
    const sheet = view?.querySelector<HTMLElement>('.pdf-sheet');
    if (!signature || !shown || !draft || !view || !sheet) return;
    const { viewport } = shown;
    const width = Math.min(viewport.width * 0.8, 180 * viewport.scale);
    const height = width * signature.height;
    const middle = view.scrollTop + view.clientHeight / 2 - sheet.offsetTop;
    const target = box ?? {
      left: (viewport.width - width) / 2,
      top: Math.max(0, Math.min(viewport.height - height, middle - height / 2)),
      width,
      height,
    };
    setTool('select');
    setSelected(draft.add(placedSignature(viewport, signature, target, fillStyle.ink, shown.page)));
  };
  usePreviewCommands(
    context,
    useMemo(
      () => [
        {
          id: 'pdf-next',
          label: 'Next PDF Page',
          aliases: ['np'],
          available: !!pdf && page < pdf.numPages,
          run: () => setPage((value) => value + 1),
        },
        {
          id: 'pdf-previous',
          label: 'Previous PDF Page',
          aliases: ['pp'],
          available: !!pdf && page > 1,
          run: () => setPage((value) => value - 1),
        },
        {
          id: 'pdf-search',
          label: 'Find in PDF…',
          aliases: ['sp', 'search pdf text'],
          primary: true,
          available: !!pdf,
          run: () => setSearchOpen(true),
        },
        {
          id: 'pdf-fit-page',
          label: 'Fit PDF Page',
          available: !!pdf,
          run: () => setZoom('page'),
        },
        {
          id: 'pdf-fit-width',
          label: 'Fit PDF Width',
          available: !!pdf,
          run: () => setZoom('width'),
        },
        {
          id: 'pdf-pages',
          label: sidebar === 'pages' ? tr('Hide PDF Pages') : tr('Show PDF Pages'),
          aliases: ['thumbnails'],
          available: !!pdf,
          run: () => setSidebar(sidebar === 'pages' ? 'none' : 'pages'),
        },
        {
          id: 'pdf-research',
          label: sidebar === 'research' ? tr('Hide PDF Research') : tr('Show PDF Research'),
          aliases: ['highlight', 'research note', 'paper details'],
          available: !!pdf && research,
          run: () => setSidebar(sidebar === 'research' ? 'none' : 'research'),
        },
        {
          id: 'pdf-outline',
          label: sidebar === 'outline' ? tr('Hide PDF Outline') : tr('Show PDF Outline'),
          aliases: ['contents', 'table of contents', 'bookmarks'],
          available: !!pdf,
          run: () => setSidebar(sidebar === 'outline' ? 'none' : 'outline'),
        },
        {
          id: 'dark-pages',
          label: () => (dark ? tr('Light Pages') : tr('Dark Pages')),
          // eslint-disable-next-line no-restricted-syntax -- British spelling finds it too
          aliases: ['dark mode', 'night', 'invert colours', 'invert colors'],
          available: !!pdf && !!pages,
          run: () => pages?.toggle(),
        },
        {
          id: 'pdf-fill',
          label: () => (filling ? tr('Done Filling In') : tr('Fill and Sign')),
          icon: 'pencil',
          aliases: ['fill form', 'sign pdf', 'signature', 'annotate', 'mark up', 'add text'],
          humanOnly: true,
          available: !!pdf && !!draft,
          run: filling ? doneFilling : startFilling,
        },
        {
          id: 'pdf-fill-clear',
          label: 'Clear What Was Filled In',
          humanOnly: true,
          available: filling && !!draft && !draft.blank,
          unavailable: tr('Fill in or mark this PDF first.'),
          run: () => draft?.clear(),
        },
        {
          id: 'pdf-print',
          label: 'Print PDF…',
          aliases: ['print'],
          available: !!pdf && printable,
          run: print,
        },
        {
          id: 'zoom-in',
          icon: 'zoom-in',
          label: 'Zoom In',
          available: !!pdf && scale < 4,
          run: () => setZoom(Math.min(4, Math.max(0.1, Math.round(scale * 1.25 * 100) / 100))),
        },
        {
          id: 'zoom-out',
          icon: 'zoom-out',
          label: 'Zoom Out',
          available: !!pdf && scale > 0.1,
          run: () => setZoom(Math.max(0.1, Math.min(4, Math.round((scale / 1.25) * 100) / 100))),
        },
      ],
      [
        pdf,
        page,
        scale,
        setPage,
        setZoom,
        sidebar,
        setSidebar,
        research,
        printable,
        print,
        dark,
        pages,
        filling,
        draft,
        startFilling,
        doneFilling,
      ],
    ),
  );
  // In a plane, ← and → turn pages, and Space and Page Down turn the page at its end, as Preview
  // does; Quick Look keeps those keys for its own files and for closing. PreviewFrame holds focus
  // on the ancestor `.preview-plane`, so listen on that plane rather than only inside `.pdf-viewer`.
  const onPageKey = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (!pdf || !context.turnsPages || event.defaultPrevented || event.metaKey || event.ctrlKey)
      return;
    if (
      event.target instanceof HTMLElement &&
      event.target.closest('input, textarea, select, button')
    )
      return;
    const box = scroll.current;
    const atEnd = !box || box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
    const atStart = !box || box.scrollTop <= 1;
    const back =
      event.key === 'ArrowLeft' ||
      (event.key === 'PageUp' && atStart) ||
      (event.key === ' ' && event.shiftKey && atStart);
    const ahead =
      event.key === 'ArrowRight' ||
      (event.key === 'PageDown' && atEnd) ||
      (event.key === ' ' && !event.shiftKey && atEnd);
    if (back && page > 1) {
      event.preventDefault();
      setPage(page - 1);
    } else if (ahead && page < pdf.numPages) {
      event.preventDefault();
      setPage(page + 1);
    }
  });
  useEffect(() => {
    if (!pdf) return;
    const host = viewer.current?.closest<HTMLElement>('.preview-plane') ?? viewer.current;
    if (!host) return;
    const listener = (event: globalThis.KeyboardEvent) => onPageKey(event);
    host.addEventListener('keydown', listener);
    return () => host.removeEventListener('keydown', listener);
  }, [pdf]);
  if (error)
    return (
      <PreviewFailure
        context={context}
        icon="pdf"
        title={tr("Can't show this PDF")}
        detail={error}
      />
    );
  if (!pdf && unlock)
    return (
      <form
        className="pdf-password"
        onSubmit={(event) => {
          event.preventDefault();
          if (!entered) return;
          password.current = entered;
          unlock.update(entered);
        }}
      >
        <Empty
          icon="pdf"
          title={tr('Enter the password to open this PDF')}
          detail={
            unlock.incorrect
              ? tr("That password isn't correct. Try again.")
              : tr("Viewer doesn't save it.")
          }
        >
          <input
            type="password"
            aria-label={tr('PDF password')}
            autoComplete="off"
            // the prompt asks for one thing: the keys go to it at once
            autoFocus
            value={entered}
            onChange={(event) => setEntered(event.target.value)}
          />
          <button type="submit" className="primary" disabled={!entered}>
            {tr('Open')}
          </button>
        </Empty>
      </form>
    );
  if (!pdf) return <Loading label={tr('Opening PDF…')} />;
  // Essential turns pages, zooms and finds; the rest are commands, in "…" and ⌘K
  const every = context.toolbar !== 'essential';
  return (
    <div className="pdf-viewer" ref={viewer}>
      <PreviewToolbar context={context}>
        {every && research && (
          <button
            {...headerItem('research', 5, ['preview.pdf-research'])}
            aria-pressed={sidebar === 'research'}
            title={tr('Highlights, notes and paper details')}
            onClick={() => setSidebar(sidebar === 'research' ? 'none' : 'research')}
          >
            {tr('Research')}
          </button>
        )}
        {draft && (
          <button
            {...headerItem('fill', 3, ['preview.pdf-fill'])}
            aria-pressed={filling}
            title={tr('Fill in the form, add text, draw, highlight and sign, in a copy')}
            onClick={filling ? doneFilling : startFilling}
          >
            {tr('Fill and Sign')}
          </button>
        )}
        {every && context.optimize && (
          <button {...headerItem('optimize', 8, ['optimize-files'])} onClick={context.optimize}>
            {tr('Optimize…')}
          </button>
        )}
        {every && context.editPDF && (
          <button {...headerItem('pdf-tools', 5, ['pdf-tools'])} onClick={context.editPDF}>
            {tr('PDF Tools…')}
          </button>
        )}
        {pageControls({ name: 'PDF', page, pages: pdf.numPages, setPage, zoom, setZoom })}
        <IconButton
          {...headerItem('search', 4, ['preview.pdf-search'])}
          icon="search"
          label={tr('Find')}
          onClick={() => setSearchOpen(true)}
        />
        {every && (
          <IconButton
            {...headerItem('pages', 7, ['preview.pdf-pages'])}
            icon="pages"
            label={sidebar === 'pages' ? tr('Hide pages') : tr('Show pages')}
            aria-pressed={sidebar === 'pages'}
            onClick={() => setSidebar(sidebar === 'pages' ? 'none' : 'pages')}
          />
        )}
        {every && (
          <IconButton
            {...headerItem('outline', 7, ['preview.pdf-outline'])}
            icon="list"
            label={sidebar === 'outline' ? tr('Hide outline') : tr('Show outline')}
            aria-pressed={sidebar === 'outline'}
            onClick={() => setSidebar(sidebar === 'outline' ? 'none' : 'outline')}
          />
        )}
        {every && pages && (
          <IconButton
            {...headerItem('dark-pages', 6, ['preview.dark-pages'])}
            icon="moon"
            label={tr('Dark pages')}
            aria-pressed={!!dark}
            onClick={pages.toggle}
          />
        )}
        {every && printable && (
          <IconButton
            {...headerItem('print', 8, ['preview.pdf-print'])}
            icon="print"
            label={tr('Print…')}
            onClick={print}
          />
        )}
      </PreviewToolbar>
      {filling && draft && (
        <FillBar
          draft={draft}
          tool={tool}
          style={fillStyle}
          saving={fill.saving}
          onTool={(next) => {
            setTool(next);
            setSelected(undefined);
          }}
          onStyle={(next) => setFillStyle({ ...fillStyle, ...next })}
          onSign={() => setSigning({})}
          onSave={fill.save}
          onDone={doneFilling}
        />
      )}
      {signing && (
        <SignaturePad
          onClose={() => setSigning(undefined)}
          onUse={() => {
            setSigning(undefined);
            placeSignature(signing.box);
          }}
        />
      )}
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
            : pdf.numPages > 1000
              ? matches.length
                ? tr('Found on {count} in the first 1,000 pages', {
                    count: plural(matches.length, 'page'),
                  })
                : tr('Not found in the first 1,000 pages')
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
      <div className="pdf-body">
        {sidebar === 'pages' && (
          <PDFThumbnails pdf={pdf} page={page} dark={dark} onSelect={setPage} />
        )}
        {sidebar === 'outline' && <PDFOutline pdf={pdf} page={page} onSelect={setPage} />}
        {research && (
          <Research
            context={context}
            visible={sidebar === 'research'}
            pdf={pdf}
            layer={layerText?.page === page ? layerText : undefined}
            onSelect={setPage}
          />
        )}
        <div className="pdf-scroll" ref={scroll}>
          <div
            className="pdf-sheet"
            data-pages={dark ? 'dark' : undefined}
            style={dark ? darkSheetStyle(dark) : undefined}
          >
            <canvas ref={canvas} />
            <div className="textLayer" ref={text} onPointerDown={() => setSelected(undefined)} />
            {filling && draft && shown?.page === page && (
              <FillLayer
                draft={draft}
                page={page}
                viewport={shown.viewport}
                fields={fill.fields}
                tool={tool}
                style={fillStyle}
                selected={selected}
                onSelect={setSelected}
                onSign={(box) => setSigning({ box })}
                words={text}
              />
            )}
            {(anchor?.region || anchor?.marks) && page === anchor.page && (
              <EvidenceOverlay
                region={anchor.region}
                marks={anchor.marks}
                label={tr('Outline on page {page}', { page })}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
