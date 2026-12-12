import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { Reference } from '../../domain/previews/bibliography/reference';
import { referenceQuery, type SearchRow } from '../../domain/previews/bibliography/catalog';
import type { ResearchContext } from './research-files';
import { MetadataLookup } from './MetadataLookup';
import { plural } from '../../domain/plural';
import { copyText, report } from '../state/store';
import { PreviewWorker } from './worker-client';
import { styles, conversions } from '../../domain/previews/bibliography/convert';
import { ChoiceButton, MenuButton } from '../ui/ChoiceMenu';
import { referenceQueryLimit } from '../../domain/workspaces/collections';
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

export function ReferenceDetails({
  context,
  current,
  rows,
  origin,
  attachment,
  open,
  onSource,
  children,
}: {
  context: Pick<ResearchContext, 'signal' | 'services'>;
  current: SearchRow;
  rows: SearchRow[];
  origin?: ReactNode;
  attachment?: ReactNode;
  open?: () => void;
  onSource?: (offset: number) => void;
  children?: ReactNode;
}) {
  const { entry, issues } = current;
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
    ['arXiv', entry.arxiv],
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
        {origin}
        {entry.key && <code>{entry.key}</code>}
        {entry.citationKey && entry.citationKey !== entry.key && (
          <code>Suggested key · {entry.citationKey}</code>
        )}
      </div>
      <h2>{entry.title || 'Untitled reference'}</h2>
      {entry.authors && <p>{entry.authors}</p>}
      {!!issues.length && <p className="reference-warning">{issues.join(' · ')}</p>}

      {attachment}
      <div className="reference-actions">
        {open && (
          <button className="button-secondary" onClick={open}>
            Open Reference
          </button>
        )}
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
        <MetadataLookup key={current.i} context={context} source={entry} />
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
        {onSource && entry.offset !== undefined && (
          <button onClick={() => onSource(entry.offset!)}>Show in Source</button>
        )}
        <span role="status">
          {busy ? 'Formatting…' : status?.entry === entry && status.message}
        </span>
      </div>

      {children}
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

export function useReferenceSearch<T extends SearchRow>(
  index: T[],
  context: Pick<ResearchContext, 'state'>,
  initial = '',
) {
  const [query, setQuery] = useState(initial);
  const [review, setReview] = useState(false);
  const [sort, setSort] = usePreviewState(context, 'bibliography.sort', 'source');
  const list = useRef<HTMLDivElement>(null);
  const checks = useMemo(() => index.filter((row) => row.issues.length).length, [index]);

  const rows = useMemo(() => {
    const match = referenceQuery(query);
    const matches = index.filter(
      (row) => (!checks || !review || !!row.issues.length) && match(row),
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

  return {
    list,
    query,
    setQuery,
    review,
    setReview,
    sort,
    setSort,
    checks,
    rows,
    total: index.length,
  };
}

export function ReferenceTools({
  search,
  children,
  graph = false,
  order,
}: {
  search: ReturnType<typeof useReferenceSearch>;
  children?: ReactNode;
  graph?: boolean;
  order?: string;
}) {
  const { list, query, setQuery, review, setReview, sort, setSort, checks, rows, total } = search;
  return (
    <div className="reference-tools">
      <input
        type="search"
        aria-label="Search references"
        placeholder="Search references"
        title={'Combine terms such as author:Patel year:2020..2025 -has:doi or title:"field guide"'}
        maxLength={referenceQueryLimit}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && rows.length && !graph) {
            event.preventDefault();
            event.stopPropagation();
            list.current?.focus();
          }
        }}
      />
      <ChoiceButton
        label="Sort references"
        choices={order ? [{ value: 'source', label: order }, ...sorts.slice(1)] : sorts}
        value={sort}
        onChoose={setSort}
      />

      {children}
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
        {rows.length === total ? plural(total, 'reference') : rows.length + ' of ' + total}
      </span>
    </div>
  );
}

export function ReferenceList<T extends SearchRow>({
  list,
  rows,
  active,
  select,
  label,
}: {
  list: RefObject<HTMLDivElement | null>;
  rows: T[];
  active: number;
  select: (i: number) => void;
  label?: (row: T) => string;
}) {
  const current = rows[active]!;
  const id = useId();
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
          const row = rows[item.index]!;
          const { entry, i, issues } = row;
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
              <span>
                {label && label(row) + ' · '}
                {entry.authors || entry.publication || entry.type}
              </span>
              {!!issues.length && <small>Check</small>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
