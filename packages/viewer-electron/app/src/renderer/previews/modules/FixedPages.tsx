import { tr } from '@/domain/language/text';
import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Empty, Loading } from '@/renderer/ui/primitives';
import { NativeOpenActions } from '@/renderer/ui/navigation/NativeOpenActions';
import type { PageMark } from '@/domain/previews/documents/fixed-page';
import { usePreviewState } from '@/renderer/previews/state';
import { usePreviewScroll } from '@/renderer/previews/scroll';
import {
  PreviewToolbar,
  usePreviewCommands,
  useSelectionReader,
} from '@/renderer/previews/controls';
import { pageControls } from '@/renderer/previews/page-controls';
import { pdfZoom, type PDFZoom } from '@/renderer/previews/pdf-viewport';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { readPage, type LoadedPage } from './package-parts';
import './fixed-pages.css';

function draw(mark: PageMark, id: string, page: LoadedPage): ReactNode {
  let item: ReactNode;
  switch (mark.kind) {
    case 'group':
      item = mark.children.map((child, i) => draw(child, id + '-' + i, page));
      break;
    case 'text':
      item = (
        <text
          x={mark.x}
          y={mark.y}
          fill={mark.fill}
          fontSize={mark.size}
          fontWeight={mark.bold ? 700 : 400}
          fontStyle={mark.italic ? 'italic' : 'normal'}
          direction={mark.rtl ? 'rtl' : 'ltr'}
          transform={mark.sideways ? 'rotate(-90 ' + mark.x + ' ' + mark.y + ')' : undefined}
        >
          {mark.text}
        </text>
      );
      break;
    case 'path': {
      const paint = mark.fill;
      item = (
        <>
          {typeof paint !== 'string' && (
            <linearGradient
              id={id + '-fill'}
              gradientUnits="userSpaceOnUse"
              x1={paint.x1}
              y1={paint.y1}
              x2={paint.x2}
              y2={paint.y2}
            >
              {paint.stops.map((stop, index) => (
                <stop key={index} offset={stop.offset} stopColor={stop.color} />
              ))}
            </linearGradient>
          )}
          <path
            d={mark.shape.data}
            fillRule={mark.shape.rule}
            fill={typeof paint === 'string' ? paint : 'url(#' + id + '-fill)'}
            stroke={mark.stroke}
            strokeWidth={mark.thickness}
          />
        </>
      );
      break;
    }
    case 'picture': {
      const resource = page.resources.get(mark.part);
      if (!resource?.dimensions) return null;
      const { x, y, width, height } = mark.viewbox ?? { ...resource.dimensions, x: 0, y: 0 };
      item = (
        <>
          <clipPath id={id + '-image'}>
            <path d={mark.shape.data} clipRule={mark.shape.rule} />
          </clipPath>
          <g clipPath={'url(#' + id + '-image)'}>
            <svg
              {...mark.viewport}
              viewBox={[x, y, width, height].join(' ')}
              preserveAspectRatio="none"
            >
              <image
                href={resource.url}
                width={resource.dimensions.width}
                height={resource.dimensions.height}
              />
            </svg>
          </g>
        </>
      );
      break;
    }
  }
  if (!mark.clip && !mark.transform && mark.opacity === undefined)
    return <Fragment key={id}>{item}</Fragment>;
  return (
    <g key={id} transform={mark.transform} opacity={mark.opacity}>
      {mark.clip ? (
        <>
          <clipPath id={id}>
            <path d={mark.clip.data} clipRule={mark.clip.rule} />
          </clipPath>
          <g clipPath={'url(#' + id + ')'}>{item}</g>
        </>
      ) : (
        item
      )}
    </g>
  );
}

interface Props {
  context: PreviewContext;
  parts: (string | undefined)[];
  names: Set<string>;
  summary: string;
}

export default function FixedPages({ context, parts, names, summary }: Props) {
  const { resource, services, evidence } = context;
  const [savedPage, setPage] = usePreviewState(context, 'xps.page', 1);
  const [view, setZoom] = usePreviewState<PDFZoom>(context, 'xps.view', 'page');
  const pages = parts.length;
  const page = Number.isInteger(savedPage) ? Math.min(pages, Math.max(1, savedPage)) : 1;
  const part = parts[page - 1];
  const zoom = pdfZoom(view);
  const prefix = useId();
  const [current, setCurrent] = useState<{ page: number; sheet?: LoadedPage; error?: string }>();
  const sheet = current?.page === page ? current.sheet : undefined;
  const scroll = useRef<HTMLDivElement>(null);
  const paper = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (evidence?.anchor.kind === 'document') setPage(evidence.anchor.block + 1);
  }, [evidence, setPage]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setCurrent(undefined);
    if (!part) {
      setCurrent({ page, error: tr('The page is missing from this document.') });
      return;
    }
    void readPage(services, resource.id, part, names, signal)
      .then((sheet) => {
        if (!signal.aborted) setCurrent({ page, sheet });
      })
      .catch(() => {
        if (!signal.aborted)
          setCurrent({ page, error: tr('The page is damaged, unsupported or larger than 4 MB.') });
      });
    return () => controller.abort();
  }, [services, resource.id, part, page, names]);

  usePreviewScroll(context.state, scroll, 'xps', { ready: !!sheet, section: page + ':' + zoom });
  useSelectionReader(() =>
    paper.current && sheet
      ? {
          name: 'XPS page ' + page,
          text: tr('Page {page} of {total}', { page, total: pages }) + ' · Zoom ' + zoom,
          anchor: { kind: 'document', block: page - 1 },
          target: paper.current.getBoundingClientRect(),
        }
      : undefined,
  );
  usePreviewCommands(
    context,
    useMemo(
      () => [
        {
          id: 'xps-previous',
          label: tr('Previous XPS Page'),
          aliases: ['pp'],
          available: page > 1,
          run: () => setPage(page - 1),
        },
        {
          id: 'xps-next',
          label: tr('Next XPS Page'),
          aliases: ['np'],
          available: page < pages,
          run: () => setPage(page + 1),
        },
        { id: 'xps-fit-page', label: tr('Fit XPS Page'), run: () => setZoom('page') },
        { id: 'xps-fit-width', label: tr('Fit XPS Width'), run: () => setZoom('width') },
      ],
      [page, pages, setPage, setZoom],
    ),
  );
  return (
    <div className="pdf-viewer fixed-pages">
      <PreviewToolbar context={context}>
        {pageControls({ name: 'XPS', page, pages, setPage, zoom, setZoom })}
      </PreviewToolbar>
      <div className="embedded-caption">
        <span>{summary}</span>
        <span className="muted">
          {sheet?.partial
            ? tr('Some objects are unavailable. Fonts are approximate.')
            : tr('Fonts are approximate.')}
        </span>
      </div>
      <div className="pdf-scroll" ref={scroll} key={page}>
        {sheet ? (
          <svg
            ref={paper}
            className="fixed-page"
            role="document"
            aria-label={tr('Page {page} of {pages}', { page, pages })}
            viewBox={[0, 0, sheet.width, sheet.height].join(' ')}
            style={{
              width: typeof zoom === 'number' ? sheet.width * zoom : '100%',
              maxWidth: zoom === 'page' ? (sheet.width / sheet.height) * 100 + 'cqh' : undefined,
            }}
          >
            {sheet.marks.map((mark, index) => draw(mark, prefix + '-' + index, sheet))}
          </svg>
        ) : current?.page === page && current.error ? (
          <Empty
            icon="file"
            title={tr('Can’t display page {page}', { page })}
            detail={current.error}
          >
            <NativeOpenActions path={resource.entry.path} />
          </Empty>
        ) : (
          <Loading label={tr('Reading page {page}…', { page })} />
        )}
      </div>
    </div>
  );
}
