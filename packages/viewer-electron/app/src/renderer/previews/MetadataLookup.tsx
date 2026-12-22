import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { errorText } from '@/renderer/ui/error-text';
import {
  identifier,
  providers,
  recordIdentifiers,
} from '@/domain/previews/bibliography/identifiers';
import { convert } from '@/domain/previews/bibliography/convert';
import type { Reference } from '@/domain/previews/bibliography/reference';
import { copyText } from '@/renderer/state/store';
import { Dialog } from '@/renderer/ui/primitives';
import type { ResearchContext } from './research-files';

const fields = [
  [tr('Title'), 'title'],
  [tr('Authors'), 'authors'],
  [tr('Date'), 'date'],
  [tr('Publication'), 'publication'],
  [tr('Publisher'), 'publisher'],
  [tr('Volume'), 'volume'],
  [tr('Issue'), 'issue'],
  [tr('Pages'), 'pages'],
  ['DOI', 'doi'],
  ['PMID', 'pmid'],
  ['arXiv', 'arxiv'],
  ['ISBN', 'isbn'],
  ['URL', 'url'],
  [tr('Type'), 'type'],
  [tr('Citation key'), 'citationKey'],
] as const;

type Props = {
  context: Pick<ResearchContext, 'signal' | 'services'>;
  source: Partial<Reference>;
};

export function MetadataLookup({ context, source }: Props) {
  const [selected, setSelected] = useState<Partial<Reference>>();
  const lookup = context.services.lookupMetadata;
  if (!lookup) return null;
  return (
    <>
      <button className="button-secondary" onClick={() => setSelected(source)}>
        {tr('Look Up Metadata…')}
      </button>
      {selected &&
        createPortal(
          <LookupDialog
            source={selected}
            signal={context.signal}
            lookup={lookup}
            close={() => setSelected(undefined)}
          />,
          document.body,
        )}
    </>
  );
}

function LookupDialog({
  source,
  signal,
  lookup,
  close,
}: {
  source: Partial<Reference>;
  signal: AbortSignal;
  lookup: NonNullable<ResearchContext['services']['lookupMetadata']>;
  close(): void;
}) {
  const choices = recordIdentifiers(source);
  const [input, setInput] = useState(choices[0]?.value ?? '');
  const [result, setResult] = useState<Reference>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [copied, setCopied] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const id = identifier(input);
  const provider = id && providers[id.kind];

  function change(value: string) {
    setInput(value);
    setResult(undefined);
    setProblem('');
    setCopied('');
  }
  async function submit() {
    if (!id || result || pending.current || signal.aborted) return;
    const controller = new AbortController();
    pending.current = controller;
    const active = AbortSignal.any([controller.signal, signal]);
    setBusy(true);
    setProblem('');
    setCopied('');
    try {
      const match = await lookup(id.value, active);
      if (active.aborted) return;
      const same = choices.some((choice) => choice.value === id.value);
      setResult(same && source.citationKey ? { ...match, citationKey: source.citationKey } : match);
    } catch (error) {
      if (!active.aborted) setProblem(errorText(error));
    } finally {
      pending.current = null;
      if (!active.aborted) setBusy(false);
    }
  }
  async function copy(format: string) {
    if (!result) return;
    try {
      setProblem('');
      await copyText(convert([result], format));
      setCopied(format + ' copied');
    } catch (error) {
      setProblem(errorText(error));
    }
  }

  return (
    <Dialog
      title={tr('Look Up Metadata')}
      onClose={close}
      className={result ? 'metadata-lookup with-result' : 'metadata-lookup'}
    >
      <div className="dialog-body">
        {result && id && provider ? (
          <div className="metadata-summary">
            <span role="status">
              {provider.label} <strong>{id.value}</strong>
            </span>
            <button type="button" className="button-secondary" onClick={() => change(input)}>
              {tr('Change Identifier')}
            </button>
          </div>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <label className="field-label">
              {tr('DOI, PMID, arXiv ID or ISBN')}
              <input
                value={input}
                disabled={busy}
                maxLength={512}
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => change(event.target.value)}
              />
            </label>
            {choices.length > 1 && (
              <div className="research-actions" aria-label={tr('Identifiers in this file')}>
                {choices.map((choice) => (
                  <button
                    type="button"
                    className="button-secondary"
                    key={choice.value}
                    disabled={busy}
                    aria-pressed={id?.value === choice.value}
                    title={choice.value}
                    onClick={() => change(choice.value)}
                  >
                    {providers[choice.kind].label}
                  </button>
                ))}
              </div>
            )}
            {provider && id ? (
              <p>
                {tr('Viewer will send only the {label}', { label: provider.label })}{' '}
                <strong>{id.value}</strong>{' '}
                {tr('to {name} ({host}). Your file and notes stay on this device.', {
                  name: provider.name,
                  host: provider.host,
                })}
              </p>
            ) : (
              <p className="muted">
                {input.trim()
                  ? tr('Check the identifier. For ISBNs, include the check digit.')
                  : tr('Enter one identifier to see which service will receive it.')}
              </p>
            )}
            <div className="metadata-submit">
              <button type="button" className="button-secondary" onClick={close}>
                {tr('Cancel')}
              </button>
              <button type="submit" className="primary" disabled={!provider || busy}>
                {busy ? tr('Looking up…') : tr('Look Up')}
              </button>
            </div>
          </form>
        )}
        {problem && (
          <p role="alert" className="error">
            {trMessage(problem)}
          </p>
        )}
        {result && provider && (
          <table aria-label={tr('Compare metadata')}>
            <thead>
              <tr>
                <th scope="col">{tr('Field')}</th>
                <th scope="col">{tr('In file')}</th>
                <th scope="col">{provider.name}</th>
              </tr>
            </thead>
            <tbody>
              {fields.map(
                ([label, field]) =>
                  (source[field] || result[field]) && (
                    <tr key={field}>
                      <th scope="row">
                        {field === 'authors' && (source.editorOnly || result.editorOnly)
                          ? tr('Contributors')
                          : label}
                      </th>
                      <td>{source[field] || '–'}</td>
                      <td>{result[field] || '–'}</td>
                    </tr>
                  ),
              )}
            </tbody>
          </table>
        )}
      </div>
      {result && (
        <footer>
          <span className="dialog-leading-action muted" role="status">
            {copied || tr('Copy the result without changing your file.')}
          </span>
          <button className="button-secondary" onClick={() => void copy('CSL JSON')}>
            {tr('Copy CSL JSON')}
          </button>
          <button className="button-secondary" onClick={() => void copy('BibTeX')}>
            {tr('Copy BibTeX')}
          </button>
          <button className="primary" onClick={close}>
            {tr('Done')}
          </button>
        </footer>
      )}
    </Dialog>
  );
}
