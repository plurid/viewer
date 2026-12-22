import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { useMemo, useState } from 'react';
import { compileCurve } from '@/domain/previews/math/curve';
import { readMath, type MathDocument } from '@/domain/previews/math/document';
import { copyText, report } from '@/renderer/state/store';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { useSelectionReader } from '@/renderer/previews/controls';
import { usePreviewState } from '@/renderer/previews/state';
import { plural } from '@/domain/plural';
import { Formula } from '@/renderer/previews/math/Formula';
import { Plot } from '@/renderer/previews/math/Plot';
import TextPreview from './TextPreview';

interface MathProps {
  context: PreviewContext;
  showLine(line: number): void;
}
function Equations({ document, context, showLine }: { document: MathDocument } & MathProps) {
  const [index, select] = usePreviewState(context, 'math.index', 0);
  const [plot, display] = useState(false);
  const position = Number.isInteger(index) && document.items[index] ? index : 0;
  const item = document.items[position]!;
  const curve = useMemo(
    () => (item.format === 'tex' ? compileCurve(item.source) : undefined),
    [item],
  );
  useSelectionReader(() => ({
    name: 'Equation · Line ' + item.line,
    text: [item.heading, item.label, item.source].filter(Boolean).join('\n'),
    anchor: { kind: 'text', line: item.line, start: 0, end: 0 },
  }));
  return (
    <section className="math-reader" aria-label="Equations">
      <div className="math-bar">
        <ChoiceButton
          label="Equation"
          value={String(position)}
          choices={document.items.map((row, i) => ({
            value: String(i),
            label: [
              i + 1,
              row.label || row.heading || 'Line ' + row.line,
              row.format === 'tex' ? row.source.slice(0, 48) : '',
            ]
              .filter(Boolean)
              .join(' · '),
          }))}
          onChoose={(value) => select(Number(value))}
        />
        <span className="muted">{plural(document.items.length, 'equation', 'equations')}</span>
      </div>
      {document.limited && (
        <p className="inline-warning">
          Showing up to 400 equations in the first 800,000 characters.
        </p>
      )}
      {document.incomplete && (
        <p className="inline-warning">
          An expression is unfinished. Open Source to check the delimiters.
        </p>
      )}
      <article className="math-page">
        <div className="math-expression">
          {document.title && <p className="muted">{document.title}</p>}
          {(item.heading || item.label) && (
            <h2>{[item.heading, item.label].filter(Boolean).join(' · ')}</h2>
          )}
          <Formula source={item.source} format={item.format} />
          <div className="math-actions">
            <button onClick={() => showLine(item.line)}>Line {item.line}</button>
            <button onClick={() => void copyText(item.source).catch(report)}>
              Copy {item.format === 'tex' ? 'LaTeX' : 'MathML'}
            </button>
            {curve && (
              <button
                aria-pressed={plot}
                className={plot ? 'selected' : ''}
                onClick={() => display(!plot)}
              >
                Plot
              </button>
            )}
          </div>
        </div>
        {curve && plot && <Plot curve={curve} key={position} />}
      </article>
    </section>
  );
}
function Body({ context, text, showLine }: MathProps & { text: string }) {
  const extension = context.resource.entry.extension;
  const document = useMemo(() => readMath(text, extension), [text, extension]);
  if (!document.items.length)
    return (
      <p className="inline-warning">
        Viewer found no complete equations. Open Source to check the document.
      </p>
    );
  return <Equations context={context} document={document} showLine={showLine} />;
}
const view = { name: 'Equations', Body };
export default function MathPreview(context: PreviewContext) {
  return (
    <TextPreview
      {...context}
      readingView={view}
      available={(text) => readMath(text, context.resource.entry.extension).items.length > 0}
    />
  );
}
