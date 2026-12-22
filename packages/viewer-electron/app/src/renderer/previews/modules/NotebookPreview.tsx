import { currentLanguage, tr, trMessage } from '@/domain/language/text';
import { useRef, Suspense, lazy } from 'react';
import type { ResourceRead } from '@/domain/contracts';
import type { Notebook, NotebookCell, NotebookOutput } from '@/domain/previews/data/notebook';
import type { PreviewContext } from '@/renderer/previews/contracts';
import type { ParsedText } from '@/renderer/previews/ParsedDocument';
import { notebookLimits, parseNotebook } from '@/domain/previews/data/notebook';
import { plural } from '@/domain/plural';
import { ParsedDocument } from '@/renderer/previews/ParsedDocument';
import { HighlightedCode, MarkdownContent } from '@/renderer/previews/Markdown';
import { usePreviewScroll } from '@/renderer/previews/scroll';
import { Disclosure } from '@/renderer/ui/Disclosure';

const SavedFormula = lazy(() => import('@/renderer/previews/math/Formula'));
function readNotebook(read: ResourceRead): ParsedText<Notebook> {
  if (read.truncated)
    return {
      notice: tr('Notebooks over 4 MB show as text.'),
    };
  const reading = parseNotebook(read.text);
  if (!reading.ok)
    return {
      notice: tr("Viewer couldn't read this notebook. {reason}", { reason: reading.reason }),
      diagnostic: reading.diagnostic,
    };
  const { notebook } = reading;
  return {
    document: notebook,
    notice:
      notebook.total > notebookLimits.cells
        ? tr('Showing the first {count} of ', {
            count: plural(notebookLimits.cells, 'cell', 'cells'),
          }) +
          tr('{total}. Source has the whole notebook.', {
            total: notebook.total.toLocaleString(currentLanguage()),
          })
        : undefined,
  };
}

function notebookSummary(notebook: Notebook): string {
  const cells = plural(notebook.total, 'cell', 'cells');
  return notebook.kernel ? `${notebook.kernel} · ${cells}` : cells;
}

const shortened = tr('Shortened to its first {text} characters.', {
  text: notebookLimits.text.toLocaleString(currentLanguage()),
});

function Output({ output, context }: { output: NotebookOutput; context: PreviewContext }) {
  switch (output.kind) {
    case 'text':
      return (
        <div className={`notebook-output is-${output.source}`}>
          <pre>{output.text}</pre>
          {output.truncated && <p className="notebook-note">{shortened}</p>}
        </div>
      );
    case 'equation':
      return (
        <div className="notebook-output">
          <Suspense fallback={<pre>{output.text}</pre>}>
            <SavedFormula source={output.text} />
          </Suspense>
        </div>
      );
    case 'markdown':
      return (
        <div className="notebook-output">
          <div className="markdown notebook-markdown">
            <MarkdownContent
              text={output.text}
              path={context.resource.entry.path}
              openRelated={context.openRelated}
            />
          </div>
          {output.truncated && <p className="notebook-note">{shortened}</p>}
        </div>
      );
    case 'image':
      return (
        <div className="notebook-output">
          <img className="notebook-image" src={output.url} alt={output.alt || tr('Cell output')} />
        </div>
      );
    case 'html':
      return (
        <div className="notebook-output">
          <p className="notebook-note">{tr('HTML output is not rendered.')}</p>
          <Disclosure variant="compact" className="notebook-html" summary={tr('HTML source')}>
            <pre>{output.source}</pre>
            {output.truncated && <p className="notebook-note">{shortened}</p>}
          </Disclosure>
        </div>
      );
    case 'error':
      return (
        <div className="notebook-output is-error">
          <pre>
            <strong>
              {output.name}
              {output.message && `: ${output.message}`}
            </strong>
            {output.traceback && `\n${output.traceback}`}
          </pre>
          {output.truncated && <p className="notebook-note">{shortened}</p>}
        </div>
      );
    case 'omitted':
      return <p className="notebook-note">{trMessage(output.reason)}</p>;
  }
}

function Cell({
  cell,
  language,
  context,
}: {
  cell: NotebookCell;
  language: string;
  context: PreviewContext;
}) {
  // Jupyter's execution count: `[ ]` for a cell that has not run
  const prompt = cell.kind === 'code' ? `[${cell.execution ?? ' '}]` : '';
  return (
    <section className={`notebook-cell is-${cell.kind}`}>
      <span className="notebook-prompt">{prompt}</span>
      <div className="notebook-cell-body">
        {cell.kind === 'markdown' ? (
          <div className="markdown notebook-markdown">
            <MarkdownContent
              text={cell.source}
              path={context.resource.entry.path}
              openRelated={context.openRelated}
              images={cell.attachments}
            />
          </div>
        ) : cell.kind === 'code' ? (
          <pre className="notebook-source">
            <HighlightedCode language={language} text={cell.source} />
          </pre>
        ) : (
          <pre className="notebook-raw">{cell.source}</pre>
        )}
        {cell.truncated && <p className="notebook-note">{shortened}</p>}
        {cell.outputs.map((output, index) => (
          <Output key={index} output={output} context={context} />
        ))}
        {cell.omittedOutputs > 0 && (
          <p className="notebook-note">
            {tr('{count} not shown.', {
              count: plural(cell.omittedOutputs, 'more output is', 'more outputs are'),
            })}
          </p>
        )}
      </div>
    </section>
  );
}

function NotebookView({ context, notebook }: { context: PreviewContext; notebook: Notebook }) {
  const scroll = useRef<HTMLDivElement>(null);
  usePreviewScroll(context.state, scroll, 'notebook', { restore: !context.evidence });
  // a kernel's language names its grammar (python, r, julia); its file extension is the fallback
  const language = (notebook.language ?? notebook.extension ?? 'text').toLowerCase();
  return (
    <div className="notebook-scroll" ref={scroll} tabIndex={0} aria-label={tr('Notebook cells')}>
      <article className="notebook">
        {notebook.cells.map((cell, index) => (
          <Cell key={index} cell={cell} language={language} context={context} />
        ))}
        {!notebook.cells.length && (
          <p className="notebook-note">{tr('This notebook has no cells.')}</p>
        )}
      </article>
    </div>
  );
}

/** A Jupyter notebook's cells in order: Markdown, highlighted code and their saved outputs. */
export default function NotebookPreview(context: PreviewContext) {
  return (
    <ParsedDocument
      context={context}
      label={tr('Notebook')}
      parse={readNotebook}
      summary={notebookSummary}
    >
      {(notebook) => <NotebookView context={context} notebook={notebook} />}
    </ParsedDocument>
  );
}
