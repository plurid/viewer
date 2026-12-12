import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { Reference } from '../../domain/previews/bibliography/reference';
import { searchText } from '../../domain/previews/bibliography/tex';
import { plural } from '../../domain/plural';
import { copyText, report } from '../state/store';
import { LocalPapers } from './LocalPapers';
import { PreviewWorker } from './worker-client';
import { styles, conversions } from '../../domain/previews/bibliography/convert';
import { ChoiceButton, MenuButton } from '../ui/ChoiceMenu';
import type { PreviewContext } from './contracts';
import { usePreviewState } from './state';

const sorts = [
  { value: 'source', label: 'File order' },
  { value: 'desc', label: 'Newest first' },
  { value: 'asc', label: 'Oldest first' },
  { value: 'authors', label: 'Author' },
  { value: 'title', label: 'Title' },
  { value: 'publication', label: 'Publication' },
  { value: 'doi', label: 'DOI' },
  { value: 'keywords', label: 'Keywords' },
  { value: 'key', label: 'Citation key' },
];
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
function sortValue(row: Reference, sort: string) {
  switch (sort) {
    case 'desc':
    case 'asc':
      return row.date.match(/\d{4}/)?.[0];
    case 'authors':
    case 'title':
    case 'publication':
    case 'doi':
    case 'keywords':
    case 'key':
      return row[sort];
  }
}

const formats = [...styles, ...conversions].map((value) => ({ value, label: value }));
function Details({
  context,
  entry,
  rows,
  onSource,
}: {
  context: PreviewContext;
  entry: Reference;
  rows: { entry: Reference }[];
  onSource: (offset: number) => void;
}) {
  const [status, setStatus] = useState<{ entry: Reference; message: string }>();
  const [busy, setBusy] = useState(false);
  const details = useRef<HTMLElement>(null);
  useEffect(() => {
    if (details.current) details.current.scrollTop = 0;
  }, [entry]);
  async function copyAs(format: string, all = false) {
    let worker: PreviewWorker | undefined;
    setBusy(true);
    try {
      worker = new PreviewWorker(
        () => new Worker(new URL('./citations.worker.ts', import.meta.url), { type: 'module' }),
        'Citation formatting',
      );
      const entries = all ? rows.map((row) => row.entry) : [entry];
      const text = await worker.request<string>({ entries, format }, context.signal);
      if (context.signal.aborted) return;
      await copyText(text);
      setStatus({ entry, message: format + ' copied' });
    } catch (error) {
      if (!context.signal.aborted) report(error);
    } finally {
      worker?.close();
      setBusy(false);
    }
  }
  function copy(label: string, value: string) {
    void copyText(value)
      .then(() => setStatus({ entry, message: label + ' copied' }))
      .catch(report);
  }
  const fields = [
    ['Date', entry.date],
    ['Publication', entry.publication],
    ['Publisher', entry.publisher],
    ['Volume', entry.volume],
    ['Issue', entry.issue],
    ['Pages', entry.pages],
    ['DOI', entry.doi],
    ['PMID', entry.pmid],
    ['ISBN / ISSN', entry.isbn],
    ['URL', entry.url],
    ['Keywords', entry.keywords],
  ] as const;
  return (
    <article
      ref={details}
      className="reference-details"
      aria-label="Reference details"
      tabIndex={0}
    >
      <div className="reference-type">
        <span>{entry.type}</span>
        {entry.key && <code>{entry.key}</code>}
        {entry.citationKey && entry.citationKey !== entry.key && (
          <code>Suggested key · {entry.citationKey}</code>
        )}
      </div>
      <h2>{entry.title || 'Untitled reference'}</h2>
      {entry.authors && <p>{entry.authors}</p>}
      {!!entry.issues.length && <p className="reference-warning">{entry.issues.join(' · ')}</p>}
      <LocalPapers context={context} entry={entry} />
      <div className="reference-actions">
        <MenuButton
          label="Copy As"
          items={formats}
          disabled={busy}
          onChoose={(value) => void copyAs(value)}
        />
        {rows.length > 1 && (
          <MenuButton
            label={'Copy ' + rows.length + ' As'}
            items={formats}
            disabled={busy}
            onChoose={(value) => void copyAs(value, true)}
          />
        )}
        {entry.citationKey && entry.citationKey !== entry.key && (
          <button className="button-secondary" onClick={() => copy('Key', entry.citationKey!)}>
            Copy Suggested Key
          </button>
        )}
        {entry.key && (
          <button className="button-secondary" onClick={() => copy('Key', entry.key!)}>
            Copy Key
          </button>
        )}
        {entry.doi && (
          <button className="button-secondary" onClick={() => copy('DOI', entry.doi!)}>
            Copy DOI
          </button>
        )}
        {entry.offset !== undefined && (
          <button onClick={() => onSource(entry.offset!)}>Show in Source</button>
        )}
        <span role="status">
          {busy ? 'Formatting…' : status?.entry === entry && status.message}
        </span>
      </div>
      <dl>
        {fields.flatMap(([label, value]) =>
          value
            ? [
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>,
              ]
            : [],
        )}
      </dl>
      {entry.abstract && (
        <>
          <h3>Abstract</h3>
          <p>{entry.abstract}</p>
        </>
      )}
    </article>
  );
}

export function BibliographyView({
  context,
  entries,
  onSource,
}: {
  context: PreviewContext;
  entries: Reference[];
  onSource: (offset: number) => void;
}) {
  const [query, setQuery] = useState('');
  const [review, setReview] = useState(false);
  const [sort, setSort] = usePreviewState(context, 'bibliography.sort', 'source');
  const [selected, select] = usePreviewState(context, 'bibliography.index', 0);
  const index = useMemo(
    () =>
      entries.map((entry, i) => ({
        entry,
        i,
        terms: searchText(
          Object.values(entry)
            .filter((value) => typeof value === 'string')
            .join(' '),
        ),
      })),
    [entries],
  );
  const checks = useMemo(() => entries.filter((entry) => entry.issues.length).length, [entries]);
  const rows = useMemo(() => {
    const search = searchText(query.trim());
    const matches = index.filter(
      ({ entry, terms }) => (!checks || !review || !!entry.issues.length) && terms.includes(search),
    );
    if (sort !== 'source')
      matches.sort((a, b) => {
        const x = sortValue(a.entry, sort),
          y = sortValue(b.entry, sort);
        if (!x || !y) return Number(!!y) - Number(!!x);
        return collator.compare(x, y) * (sort === 'desc' ? -1 : 1);
      });
    return matches;
  }, [index, sort, query, review, checks]);
  const active = Math.max(
    0,
    rows.findIndex((row) => row.i === selected),
  );
  const current = rows[active];
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => list.current,
    estimateSize: () => 70,
    getItemKey: (i) => rows[i]!.i,
    overscan: 6,
  });
  useEffect(() => {
    if (rows.length) virtual.scrollToIndex(active, { align: 'auto' });
  }, [rows, active, virtual]);
  return (
    <section className="bibliography" aria-label="Bibliography">
      <div className="reference-tools">
        <input
          type="search"
          aria-label="Search references"
          placeholder="Search references"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' && current) {
              event.preventDefault();
              event.stopPropagation();
              list.current?.focus();
            }
          }}
        />
        <ChoiceButton label="Sort references" choices={sorts} value={sort} onChoose={setSort} />
        {checks > 0 && (
          <button
            className="button-secondary"
            aria-pressed={review}
            onClick={() => setReview(!review)}
          >
            Check {checks}
          </button>
        )}
        <span role="status">
          {rows.length === entries.length
            ? plural(entries.length, 'reference')
            : rows.length + ' of ' + entries.length}
        </span>
      </div>
      {current ? (
        <div className="reference-body">
          <div
            ref={list}
            role="listbox"
            aria-label="References"
            aria-activedescendant={id + '-' + current.i}
            className="reference-list"
            tabIndex={0}
            onKeyDown={(event) => {
              const destination =
                event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? rows.length - 1
                    : event.key === 'ArrowDown'
                      ? Math.min(active + 1, rows.length - 1)
                      : event.key === 'ArrowUp'
                        ? Math.max(0, active - 1)
                        : undefined;
              if (destination === undefined) return;
              event.preventDefault();
              event.stopPropagation();
              select(rows[destination]!.i);
            }}
          >
            <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
              {virtual.getVirtualItems().map((item) => {
                const { entry, i } = rows[item.index]!;
                return (
                  <div
                    key={i}
                    role="option"
                    aria-selected={current.i === i}
                    id={id + '-' + i}
                    aria-posinset={item.index + 1}
                    aria-setsize={rows.length}
                    data-index={item.index}
                    ref={virtual.measureElement}
                    style={{ position: 'absolute', top: item.start, width: '100%' }}
                    className="reference-row"
                    onClick={() => {
                      select(i);
                      list.current?.focus({ preventScroll: true });
                    }}
                  >
                    <strong>{entry.title || entry.key || 'Untitled reference'}</strong>
                    <span className="tabular">{entry.date.match(/\d{4}/)?.[0]}</span>
                    <span>{entry.authors || entry.publication || entry.type}</span>
                    {!!entry.issues.length && <small>Check</small>}
                  </div>
                );
              })}
            </div>
          </div>
          <Details
            context={context}
            rows={rows}
            entry={current.entry}
            onSource={(offset) => {
              select(current.i);
              onSource(offset);
            }}
          />
        </div>
      ) : (
        <p className="reference-empty" role="status">
          No matching references
        </p>
      )}
    </section>
  );
}
