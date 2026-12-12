import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { Reference } from '../../domain/previews/bibliography/reference';
import {
  libraryIndex,
  referenceQuery,
  referenceTarget,
  type ReferenceRow,
} from '../../domain/previews/bibliography/catalog';
import { MetadataLookup } from './MetadataLookup';
import { ReferenceLinks } from './ReferenceLinks';
import { useNearby, type Nearby } from './nearby';
import {
  localFolder,
  researchLabel,
  researchBase,
  type ResearchContext,
  type ResearchFolders,
} from './research-files';
import { ResearchCollections, collectionFolders } from './ResearchCollections';
import { FolderControls } from './ResearchFolders';
import { CitationGraph } from './CitationGraph';
import { plural } from '../../domain/plural';
import { copyText, report } from '../state/store';
import { LocalPapers } from './LocalPapers';
import { PreviewWorker } from './worker-client';
import { styles, conversions } from '../../domain/previews/bibliography/convert';
import { ChoiceButton, MenuButton } from '../ui/ChoiceMenu';
import { referenceQueryLimit, type ResearchCollection } from '../../domain/workspaces/collections';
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
  current,
  index,
  follow,
  rows,
  onSource,
  folders,
  result,
  research,
}: {
  research?: Nearby;
  folders: ResearchFolders;
  result?: Nearby;
  context: ResearchContext;
  current: ReferenceRow;
  index: ReferenceRow[];
  follow: (row: ReferenceRow) => void;
  rows: { entry: Reference }[];
  onSource: (offset: number) => void;
}) {
  const { entry, file, issues } = current;
  const local = file.path === context.resource?.entry.path;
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
        {!local && <span title={file.path}>{researchLabel(file, researchBase(context))}</span>}
        {entry.key && <code>{entry.key}</code>}
        {entry.citationKey && entry.citationKey !== entry.key && (
          <code>Suggested key · {entry.citationKey}</code>
        )}
      </div>
      <h2>{entry.title || 'Untitled reference'}</h2>
      {entry.authors && <p>{entry.authors}</p>}
      {!!issues.length && <p className="reference-warning">{issues.join(' · ')}</p>}
      {(local || result) && (
        <LocalPapers
          key={result ? 'indexed' : 'local'}
          context={context}
          entry={entry}
          library={file}
          indexed={result?.pdfs}
        />
      )}
      <div className="reference-actions">
        {!local && (
          <button className="button-secondary" onClick={() => follow(current)}>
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
        <MetadataLookup key={file.path + ':' + current.index} context={context} source={entry} />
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
        {local && entry.offset !== undefined && (
          <button onClick={() => onSource(entry.offset!)}>Show in Source</button>
        )}
        <span role="status">
          {busy ? 'Formatting…' : status?.entry === entry && status.message}
        </span>
      </div>
      <ReferenceLinks
        context={context}
        index={index}
        current={current}
        follow={follow}
        folders={folders}
        research={research}
      />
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

const noEntries: Reference[] = [];
export function BibliographyView({
  context,
  entries = noEntries,
  onSource,
  collection,
}: {
  context: ResearchContext;
  entries?: Reference[];
  onSource?: (offset: number) => void;
  collection?: ResearchCollection;
}) {
  const [query, setQuery] = useState(collection?.query ?? '');
  const [review, setReview] = useState(false);
  const [sort, setSort] = usePreviewState(context, 'bibliography.sort', 'source');
  const [selected, selectLocal] = usePreviewState(context, 'bibliography.index', 0);
  const [scope, setScope] = useState<'local' | 'libraries' | 'research'>(
    collection ? 'libraries' : 'local',
  );
  const folder = scope !== 'local';
  const [graph, setGraph] = useState(false);
  const [folders, setFolders] = useState<ResearchFolders>(() =>
    collection ? collectionFolders(collection) : localFolder,
  );
  const [external, setExternal] = useState<{ path: string; index: number; key?: string }>();
  const { result, refresh } = useNearby(
    context,
    scope === 'research' ? 'research' : 'libraries',
    folder,
    folders,
  );
  const file = context.resource?.entry;
  const base = researchBase(context);
  const index = useMemo(
    () => libraryIndex([...(file ? [{ file, entries }] : []), ...(result?.libraries ?? [])]),
    [file, entries, result],
  );
  const checks = useMemo(() => index.filter((row) => row.issues.length).length, [index]);
  function select(i: number) {
    const row = index[i];
    if (!row) return;
    if (row.file.path !== file?.path) {
      setExternal({ path: row.file.path, index: row.index, key: row.entry.citationKey });
      return;
    }
    setExternal(undefined);
    selectLocal(row.index);
  }
  function follow(row: ReferenceRow) {
    if (row.file.path !== file?.path) {
      context.openEvidence?.(referenceTarget(row));
      return;
    }
    setQuery('');
    setReview(false);
    select(row.i);
  }
  const [missing, setMissing] = useState(false);
  const lastTarget = useRef<ResearchContext['evidence']>(undefined);
  useEffect(() => {
    const target = context.evidence;
    const anchor = target?.anchor;
    if (!target || anchor?.kind !== 'reference' || target === lastTarget.current) return;
    lastTarget.current = target;
    const i = anchor.index ?? entries.findIndex((entry) => entry.citationKey === anchor.key);
    if (entries[i]?.citationKey !== anchor.key) {
      setMissing(true);
      return;
    }
    setExternal(undefined);
    setReview(false);
    setQuery('');
    setMissing(false);
    setGraph(false);
    selectLocal(i);
  }, [context.evidence, entries, selectLocal]);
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
  const active = Math.max(
    0,
    rows.findIndex((row) =>
      external
        ? row.file.path === external.path &&
          row.index === external.index &&
          row.entry.citationKey === external.key
        : row.i === selected,
    ),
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
    if (!graph && rows.length) virtual.scrollToIndex(active, { align: 'auto' });
  }, [rows, active, virtual, graph]);
  return (
    <section className="bibliography" aria-label="Bibliography">
      <div className="reference-tools">
        <input
          type="search"
          aria-label="Search references"
          placeholder="Search references"
          title={
            'Combine terms such as author:Patel year:2020..2025 -has:doi or title:"field guide"'
          }
          maxLength={referenceQueryLimit}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' && current && !graph) {
              event.preventDefault();
              event.stopPropagation();
              list.current?.focus();
            }
          }}
        />
        <ChoiceButton label="Sort references" choices={sorts} value={sort} onChoose={setSort} />
        {context.openEvidence &&
          (collection || (file?.kind === 'file' && !context.resource?.derivation)) && (
            <>
              {!collection && (
                <button
                  className="button-secondary"
                  aria-pressed={folder}
                  title={
                    folder
                      ? 'Show only this bibliography'
                      : 'Include bibliographies in the selected folders'
                  }
                  onClick={() => {
                    setScope(folder ? 'local' : 'libraries');
                    setGraph(false);
                    setExternal(undefined);
                    setReview(false);
                  }}
                >
                  Folder Libraries
                </button>
              )}
              <button
                className="button-secondary"
                aria-pressed={graph}
                title={
                  graph
                    ? 'Return to the reference list'
                    : 'Explore connected references, people, manuscripts and PDFs in these folders'
                }
                onClick={() => {
                  setScope('research');
                  setGraph(!graph);
                }}
              >
                {graph ? 'Reference List' : 'Citation Graph'}
              </button>
            </>
          )}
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
          {rows.length === index.length
            ? plural(index.length, 'reference')
            : rows.length + ' of ' + index.length}
        </span>
      </div>
      {missing && <p className="inline-warning">The linked reference could not be found.</p>}
      {folder && (
        <div className="reference-scope">
          <span role="status">
            {result
              ? plural(result.libraries.length + Number(!!file), 'library', 'libraries') +
                ' · ' +
                plural(result.folderCount, 'folder') +
                ' · ' +
                plural(result.pdfs.length, 'PDF') +
                (scope === 'research'
                  ? ' · ' + plural(result.manuscripts.length, 'manuscript')
                  : '')
              : 'Indexing folders…'}
          </span>
          <FolderControls context={context} folders={folders} change={setFolders} />
          <ResearchCollections
            context={context}
            folders={folders}
            query={query}
            apply={(item) => {
              setExternal(undefined);
              setReview(false);
              setQuery(item.query ?? '');
              setFolders(collectionFolders(item));
            }}
          />
          {result && <button onClick={refresh}>Refresh</button>}
          {!!result?.warnings.length && (
            <span className="reference-warning">{result.warnings.join(' ')}</span>
          )}
        </div>
      )}
      {collection && !result ? (
        <p role="status" className="reference-empty">
          Reading bibliographies…
        </p>
      ) : graph && !result ? (
        <p role="status" className="reference-empty">
          Building citation graph…
        </p>
      ) : current && graph && result ? (
        <CitationGraph
          context={context}
          current={current}
          index={index}
          results={result}
          rows={rows}
          active={active}
          choose={(row) => {
            if (!rows.includes(row)) {
              setQuery('');
              setReview(false);
            }
            select(row.i);
          }}
          open={() => {
            if (current.file.path === file?.path) {
              select(current.i);
              setGraph(false);
            } else follow(current);
          }}
        />
      ) : current ? (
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
                const { entry, i, file: origin, issues } = rows[item.index]!;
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
                      {folder && researchLabel(origin, base) + ' · '}
                      {entry.authors || entry.publication || entry.type}
                    </span>
                    {!!issues.length && <small>Check</small>}
                  </div>
                );
              })}
            </div>
          </div>
          <Details
            context={context}
            folders={folder ? folders : localFolder}
            result={result}
            research={scope === 'research' ? result : undefined}
            rows={rows}
            index={index}
            current={current}
            follow={follow}
            onSource={(offset) => {
              select(current.i);
              onSource?.(offset);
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
