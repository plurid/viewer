import { currentLanguage, tr, trMessage } from '@/domain/language/text';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { MAX_TEXT_BYTES } from '@/domain/editing/documents';
import { errorText } from '@/renderer/ui/error-text';
import type { matchCitations } from '@/domain/previews/bibliography/catalog';
import { citedReferences } from '@/domain/previews/bibliography/catalog';
import type { Reference } from '@/domain/previews/bibliography/reference';
import { formatReferences } from './format-references';
import { plural } from '@/domain/plural';
import { copyText } from '@/renderer/state/store';
import { Dialog } from '@/renderer/ui/primitives';

const previewLimit = 16384;
const formats = {
  BibTeX: 'bib',
  'CSL JSON': 'csl.json',
  RIS: 'ris',
};
type Format = keyof typeof formats;

type Props = {
  name: string;
  partial: boolean;
  review: ReturnType<typeof matchCitations>;
};

export function ExportCited(props: Props) {
  const [opened, open] = useState<Props['review']>();
  // A refresh invalidates the displayed references. A first click may arrive before mount effects run.
  const active = opened === props.review;
  useEffect(() => {
    if (opened && !active) open(undefined);
  }, [opened, active]);
  return (
    <>
      <button
        className="button-secondary export-cited"
        title={tr('Export matched and resolved references from the whole manuscript')}
        onClick={() => open(props.review)}
      >
        {tr('Export Cited…')}
      </button>
      {active &&
        createPortal(<ExportDialog {...props} close={() => open(undefined)} />, document.body)}
    </>
  );
}

function useCitedText(entries: Reference[], format: Format) {
  const [output, setOutput] = useState<{ entries: Reference[]; text?: string; problem?: string }>();
  useEffect(() => {
    if (!entries.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    void formatReferences(entries, format, signal).then(
      (text) => {
        if (!signal.aborted) setOutput({ entries, text });
      },
      (error) => {
        if (!signal.aborted) setOutput({ entries, problem: errorText(error) });
      },
    );
    return () => controller.abort();
  }, [entries, format]);
  return output?.entries === entries ? output : undefined;
}

function ExportDialog({ name, review, partial, close }: Props & { close: () => void }) {
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [format, setFormat] = useState<Format>('BibTeX');
  const [status, setStatus] = useState('');
  const { entries, missing, ambiguous, unsupported, resolved } = useMemo(
    () => citedReferences(review, format),
    [review, format],
  );
  const skipped = new Intl.ListFormat(currentLanguage()).format(
    [
      missing && plural(missing, partial ? 'unverified key' : 'missing key'),
      ambiguous && plural(ambiguous, 'ambiguous key'),
      unsupported && plural(unsupported, 'key') + ' Viewer cannot export to ' + format,
      review.includeAll && review.unkeyed && plural(review.unkeyed, 'reference') + ' without a key',
    ].filter((line): line is string => typeof line === 'string'),
  );
  const output = useCitedText(entries, format);
  const text = output?.text ?? '';
  const tooLarge = useMemo(() => new TextEncoder().encode(text).length > MAX_TEXT_BYTES, [text]);
  const stem = name
    .replace(/\.[^.]+$/, '')
    .replace(/[/\\:\p{Cc}\p{Cf}]/gu, '-')
    .replace(/^[.\s]+/, '');
  const filename =
    (Array.from(stem).slice(0, 58).join('') || tr('Manuscript')) + '-cited.' + formats[format];
  async function send(save: boolean) {
    if (busy || !text || (save && tooLarge)) return;
    setStatus('');
    setBusy(true);
    setProblem('');
    try {
      if (save) {
        const session = crypto.randomUUID();
        try {
          if (await window.viewer.textSaveAs(text, filename, session)) close();
        } finally {
          await window.viewer.textEditEnd(session);
        }
      } else {
        await copyText(text);
        setStatus(tr('{format} copied', { format }));
      }
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title={tr('Export Cited References')} onClose={close} className="cited-export">
      <div className="dialog-body">
        <div className="citation-filters" role="group" aria-label={tr('Bibliography format')}>
          {(Object.keys(formats) as Format[]).map((choice) => (
            <button
              key={choice}
              disabled={busy}
              aria-pressed={choice === format}
              onClick={() => {
                setProblem('');
                setStatus('');
                setFormat(choice);
              }}
            >
              {choice}
            </button>
          ))}
        </div>
        <div className="cited-summary">
          <strong>{filename}</strong>
          <span className="muted">
            {plural(entries.length, 'reference')}
            {resolved > 0 && ' · ' + plural(resolved, 'resolved key')}
          </span>
        </div>
        {review.includeAll && (
          <p className="muted">{tr('The manuscript requests all references.')}</p>
        )}
        {partial && (
          <p className="inline-warning">
            {tr(
              'Partial check. The export only covers the citations and references Viewer could read. Other records may change these matches.',
            )}
          </p>
        )}
        {skipped && (
          <p className="inline-warning">
            {tr('Excluded {skipped}.', { skipped })}
            {ambiguous > 0 &&
              tr(' To resolve a key, return to Ambiguous and choose Use for Export.')}
          </p>
        )}
        {tooLarge && (
          <p className="inline-warning">
            {tr('This bibliography exceeds the 4 MiB file limit. Use Copy for the full text.')}
          </p>
        )}
        {text.length > previewLimit && (
          <p className="muted">{tr('Preview shortened. The export includes the full text.')}</p>
        )}
        {!entries.length ? (
          <p>
            {unsupported
              ? tr('Choose CSL JSON to preserve the original keys.')
              : tr('No references to export.')}
          </p>
        ) : !output ? (
          <p role="status">{tr('Formatting…')}</p>
        ) : output.problem ? (
          <p role="alert" className="error">
            {trMessage(output.problem)}
          </p>
        ) : (
          <pre key={format} tabIndex={0} aria-label={tr('Bibliography preview')}>
            {text.slice(0, previewLimit)}
          </pre>
        )}

        {problem && (
          <p role="alert" className="error">
            {trMessage(problem)}
          </p>
        )}
      </div>
      <footer>
        <button
          className="button-secondary dialog-leading-action"
          disabled={busy || !text}
          onClick={() => void send(false)}
        >
          {tr('Copy')}
        </button>
        {status && <span role="status">{status}</span>}
        <button onClick={close}>{status ? tr('Done') : tr('Cancel')}</button>
        <button
          className="primary"
          disabled={busy || !text || tooLarge}
          onClick={() => void send(true)}
        >
          {tr('Save As…')}
        </button>
      </footer>
    </Dialog>
  );
}
