import { tr } from '@/domain/language/text';
import { IconButton } from '@/renderer/ui/primitives';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { NumberField } from '@/renderer/ui/NumberField';
import { headerItem } from '@/renderer/workspace/header-overflow';
import { pdfZoom, type PDFZoom } from './pdf-viewport';

interface PageControls {
  name: 'PDF' | 'DjVu' | 'XPS';
  page: number;
  pages: number;
  setPage(page: number): void;
  zoom: PDFZoom;
  setZoom(zoom: PDFZoom): void;
}

export function pageNavigation({
  id,
  page,
  pages,
  setPage,
}: Pick<PageControls, 'page' | 'pages' | 'setPage'> & { id: string }) {
  return (
    <>
      <IconButton
        {...headerItem('previous', 3, ['preview.' + id + '-previous'])}
        icon="left"
        label={tr('Previous page')}
        disabled={page <= 1}
        onClick={() => setPage(page - 1)}
      />
      {/* typing "15" waits for the 5: the page changes on Return or when the field is left */}
      <NumberField
        className="page-number"
        aria-label={tr('Page number')}
        min={1}
        max={pages}
        value={page}
        onCommit={setPage}
      />
      <span className="muted readout pdf-page-count">/ {pages}</span>
      <IconButton
        {...headerItem('next', 3, ['preview.' + id + '-next'])}
        icon="right"
        label={tr('Next page')}
        disabled={page >= pages}
        onClick={() => setPage(page + 1)}
      />
    </>
  );
}

/** PreviewToolbar needs the individual controls to measure their overflow. */
export function pageControls({ name, page, pages, setPage, zoom, setZoom }: PageControls) {
  return (
    <>
      {pageNavigation({ id: name.toLowerCase(), page, pages, setPage })}
      <ChoiceButton
        label={tr('{name} zoom', { name })}
        className="pdf-zoom-choice"
        value={String(zoom)}
        choices={[
          { value: 'page', label: tr('Fit Page') },
          { value: 'width', label: tr('Fit Width') },
          ...[
            ...new Set([
              0.25,
              0.5,
              0.75,
              1,
              1.25,
              1.5,
              2,
              3,
              4,
              ...(typeof zoom === 'number' ? [zoom] : []),
            ]),
          ]
            .sort((a, b) => a - b)
            .map((value) => ({ value: String(value), label: `${Math.round(value * 100)}%` })),
        ]}
        onChoose={(value) =>
          setZoom(pdfZoom(value === 'page' || value === 'width' ? value : Number(value)))
        }
      />
    </>
  );
}
