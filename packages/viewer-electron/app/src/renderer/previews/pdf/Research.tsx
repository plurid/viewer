import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { FileRelation, Passage } from '@/domain/files/relationships';
import { sourceVersion, sameSourceVersion } from '@/domain/files/inspection';
import { errorText } from '@/renderer/ui/error-text';
import type { Paper } from '@/domain/previews/bibliography/papers';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { MetadataLookup } from '@/renderer/previews/MetadataLookup';
import { inspectPaper } from './paper-info';
import { selectedPassage, passageRange } from './passages';

export interface RenderedText {
  element: HTMLElement;
  page: number;
}

export function Research({
  context,
  pdf,
  visible,
  layer,
  onSelect,
}: {
  context: PreviewContext;
  pdf: PDFDocumentProxy;
  visible: boolean;
  layer?: RenderedText;
  onSelect(page: number): void;
}) {
  const {
    relationships,
    resource: { entry },
    signal,
    reference,
  } = context;
  const [notes, setNotes] = useState<FileRelation[]>([]);
  const [selection, setSelection] = useState<Passage>();
  const [editing, setEditing] = useState<FileRelation>();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [paper, setPaper] = useState<Paper>();
  const [jump, setJump] = useState<Passage>();
  const [linked, setLinked] = useState(true);
  useEffect(() => {
    if (!relationships) return;
    let live = true;
    void relationships({ kind: 'passages', file: entry.path })
      .then((reply) => {
        if (live && reply && 'relations' in reply) setNotes(reply.relations);
      })
      .catch((error) => {
        if (live) setProblem(errorText(error));
      });
    return () => {
      live = false;
    };
  }, [entry, relationships, visible]);
  useEffect(() => {
    if (!visible || paper) return;
    let live = true;
    void inspectPaper(pdf)
      .then((result) => {
        if (live) setPaper(result);
      })
      .catch(() => {
        if (live) setPaper({});
      });
    return () => {
      live = false;
    };
  }, [visible, pdf, paper]);
  useEffect(() => {
    if (!layer || busy || editing || note) return;
    const { element, page } = layer;
    const listen = () => {
      const next = selectedPassage(element, page);
      if (next) setSelection(next);
    };
    element.ownerDocument.addEventListener('selectionchange', listen);
    return () => element.ownerDocument.removeEventListener('selectionchange', listen);
  }, [layer, busy, editing, note]);
  useEffect(() => {
    if (!layer || typeof Highlight === 'undefined') return;
    const highlights = CSS.highlights.get('pdf-passage') ?? new Highlight();
    const ranges: Range[] = [];
    for (const item of notes) {
      if (
        !item.passage ||
        item.passage.page !== layer.page ||
        !item.from.version ||
        !sameSourceVersion(item.from.version, sourceVersion(entry))
      )
        continue;
      const range = passageRange(layer.element, item.passage);
      if (range) {
        highlights.add(range);
        ranges.push(range);
      }
    }
    if (ranges.length) CSS.highlights.set('pdf-passage', highlights);
    return () => {
      for (const range of ranges) highlights.delete(range);
      if (!highlights.size) CSS.highlights.delete('pdf-passage');
    };
  }, [entry, layer, notes]);
  useEffect(() => {
    if (!jump || !layer || jump.page !== layer.page) return;
    const range = passageRange(layer.element, jump);
    const scroll = layer.element.closest('.pdf-scroll');
    if (range && scroll) {
      const rect = range.getBoundingClientRect();
      const bounds = scroll.getBoundingClientRect();
      scroll.scrollBy({
        top: rect.top - bounds.top - bounds.height / 2,
        left: rect.left - bounds.left - bounds.width / 3,
      });
    }
    setJump(undefined);
  }, [jump, layer]);

  async function save() {
    if (!selection || busy || !relationships) return;
    setBusy(true);
    setProblem('');
    try {
      const result = editing
        ? await relationships({
            kind: 'edit-passage',
            file: entry.path,
            id: editing.id,
            previous: editing.note ?? '',
            note,
          })
        : await relationships({
            kind: 'save-passage',
            file: entry.path,
            version: sourceVersion(entry),
            library: linked ? reference?.path : undefined,
            passage: { ...selection, key: linked ? reference?.key : undefined },
            note,
          });
      if (!result || !('id' in result)) throw new Error(tr('Could not save this highlight.'));
      if (signal.aborted) return;
      setNotes((before) =>
        before.some((item) => item.id === result.id)
          ? before.map((item) => (item.id === result.id ? result : item))
          : [...before, result],
      );
      setEditing(undefined);
      setSelection(undefined);
      setNote('');
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  if (!visible) return null;
  const long = !!selection && selection.quote.length > 2000;
  return (
    <aside className="pdf-research" aria-label={tr('PDF research')}>
      <strong>{tr('Highlights and notes')}</strong>
      {problem && (
        <p className="inline-warning" role="alert">
          {trMessage(problem)}
        </p>
      )}
      {selection ? (
        <>
          <blockquote>
            {tr('Page {page} · {quote}', {
              page: selection.page,
              quote: selection.quote.slice(0, 2000),
            })}
          </blockquote>
          {long && <p className="inline-warning">{tr('Select up to 2,000 characters.')}</p>}
          <textarea
            aria-label={tr('Research note')}
            rows={3}
            maxLength={4000}
            value={note}
            placeholder={tr('Add a note (optional)')}
            disabled={busy}
            onChange={(event) => setNote(event.target.value)}
          />
          {!editing && reference && (
            <label title={reference.path}>
              <input
                type="checkbox"
                checked={linked}
                onChange={(e) => setLinked(e.target.checked)}
              />{' '}
              {tr('Link to {key} in', { key: reference.key })} {reference.path.split('/').at(-1)}
            </label>
          )}
          <div className="reference-actions">
            <button className="primary" onClick={() => void save()} disabled={long || busy}>
              {editing ? tr('Save Note') : tr('Save Highlight')}
            </button>
            <button
              disabled={busy}
              onClick={() => {
                setEditing(undefined);
                setSelection(undefined);
                setNote('');
              }}
            >
              {tr('Cancel')}
            </button>
          </div>
        </>
      ) : (
        <span className="muted">
          {tr('Select text on a page to highlight it and add a note. Saved in Viewer.')}
        </span>
      )}
      {notes.map((item) => {
        const passage = item.passage;
        if (!passage) return null;
        const changed =
          !item.from.version || !sameSourceVersion(item.from.version, sourceVersion(entry));
        return (
          <article key={item.id}>
            <button
              disabled={changed}
              onClick={() => {
                setJump(passage);
                onSelect(passage.page);
              }}
            >
              {tr('Page {page}', { page: passage.page })}
            </button>
            <button
              disabled={busy || !!selection}
              onClick={(event) => {
                setEditing(item);
                setSelection(passage);
                setNote(item.note ?? '');
                event.currentTarget.closest('aside')?.scrollTo(0, 0);
              }}
            >
              {item.note ? tr('Edit Note') : tr('Add Note')}
            </button>
            {changed && <span className="muted"> {tr('Earlier version')}</span>}
            <blockquote>{passage.quote}</blockquote>
            {item.note && <p>{item.note}</p>}
            {passage.key && (
              <button
                title={item.to.path}
                onClick={() => {
                  if (context.openEvidence && item.to.version && passage.key)
                    context.openEvidence({
                      path: item.to.path,
                      version: item.to.version,
                      anchor: { kind: 'reference', key: passage.key },
                      quote: '',
                    });
                  else context.openRelated?.(item.to.path);
                }}
              >
                {passage.key} · {item.to.path.split('/').at(-1)}
              </button>
            )}
          </article>
        );
      })}
      {paper && (Object.values(paper).some(Boolean) || context.services.lookupMetadata) && (
        <article>
          <strong>{tr('Paper details')}</strong>
          {!Object.values(paper).some(Boolean) && (
            <p className="muted">{tr('Enter a publication identifier to find this paper.')}</p>
          )}
          {paper.title && <p>{paper.title}</p>}
          {paper.authors && <p>{paper.authors}</p>}
          {paper.doi && <p>{tr('DOI {doi}', { doi: paper.doi })}</p>}
          {paper.pmid && <p>{tr('PMID {pmid}', { pmid: paper.pmid })}</p>}
          {paper.arxiv && <p>{tr('arXiv {arxiv}', { arxiv: paper.arxiv })}</p>}
          {paper.isbn && <p>{tr('ISBN {isbn}', { isbn: paper.isbn })}</p>}
          {paper.abstract && (
            <details>
              <summary>{tr('Abstract')}</summary>
              {paper.abstract}
            </details>
          )}
          <MetadataLookup context={context} source={paper} />
        </article>
      )}
    </aside>
  );
}
